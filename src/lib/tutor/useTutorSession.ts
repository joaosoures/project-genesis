import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AudioQueue, type SpeechResult } from "./audioQueue";
import { cleanForDisplay, extractImageQueries, takeSentences } from "./sentenceChunker";
import { MedicalImage, searchMedicalImage } from "./medicalImage";
import { mark, report, resetMarks } from "./perf";

export type TutorStatus = "idle" | "listening" | "thinking" | "speaking";

export interface TutorMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  images: MedicalImage[];
  chunks?: string[];
  streaming?: boolean;
}

export interface TutorContext {
  summaryText: string;
  section: string;
  selection: string;
  voiceOn: boolean;
}

interface CachedConversation {
  messages: TutorMessage[];
  history: { role: "user" | "assistant"; content: string }[];
}

const conversations = new Map<string, CachedConversation>();
const FN_BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;
const ANON_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
const MAX_HISTORY = 12;
const uid = () => Math.random().toString(36).slice(2, 10);

function createLimiter(max: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function acquire(): Promise<() => void> {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active--;
      waiting.shift()?.();
    };
  };
}

const acquireTts = createLimiter(3);

export function unlockAudio(ctx: AudioContext) {
  const buffer = ctx.createBuffer(1, 1, 22050);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start(0);
  return ctx.resume();
}

export function useTutorSession(getContext: () => TutorContext, materialId: string) {
  const cached = conversations.get(materialId);
  const [messages, setMessages] = useState<TutorMessage[]>(cached?.messages ?? []);
  const [status, setStatus] = useState<TutorStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const queueRef = useRef<AudioQueue | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const historyRef = useRef<CachedConversation["history"]>(cached?.history ?? []);
  const tokenRef = useRef<string | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);

  const updateMessages = (update: (list: TutorMessage[]) => TutorMessage[]) => {
    const current = conversations.get(materialId)?.messages ?? messages;
    const next = update(current);
    conversations.set(materialId, { ...(conversations.get(materialId) ?? { history: historyRef.current, messages: [] }), messages: next });
    setMessages(next);
  };

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => { tokenRef.current = session?.access_token ?? null; });
    return () => data.subscription.unsubscribe();
  }, []);

  const authHeaders = async (): Promise<Record<string, string>> => {
    if (!tokenRef.current) {
      const { data } = await supabase.auth.getSession();
      tokenRef.current = data.session?.access_token ?? null;
    }
    return { Authorization: `Bearer ${tokenRef.current ?? ""}`, apikey: ANON_KEY };
  };

  const stopAll = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    queueRef.current?.stop();
    queueRef.current = null;
  };

  const releaseWarmup = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    analyserRef.current = null;
    void audioCtxRef.current?.close();
    audioCtxRef.current = null;
  };

  const warmUp = async () => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioContext();
      void unlockAudio(audioCtxRef.current).catch(() => undefined);
    }
    if (!streamRef.current && navigator.mediaDevices?.getUserMedia) {
      void navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then((stream) => {
        if (audioCtxRef.current) streamRef.current = stream;
        else stream.getTracks().forEach((track) => track.stop());
      }).catch(() => undefined);
    }
    const headers = await authHeaders();
    void Promise.all(["tutor-chat", "tutor-stt", "tutor-tts"].map((name) =>
      fetch(`${FN_BASE}/${name}`, { method: "OPTIONS", headers }).catch(() => undefined),
    ));
  };

  const startListening = async () => {
    setError(null);
    stopAll();
    if (!navigator.mediaDevices?.getUserMedia) { setError("Seu navegador não permite usar o microfone."); return; }
    if (audioCtxRef.current?.state === "suspended") await audioCtxRef.current.resume().catch(() => undefined);
    try {
      const stream = streamRef.current ?? await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      streamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : undefined;
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data.size > 0) chunksRef.current.push(event.data); };
      recorder.start(250);
      recorderRef.current = recorder;
      const ctx = audioCtxRef.current ?? new AudioContext();
      audioCtxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      ctx.createMediaStreamSource(stream).connect(analyser);
      analyserRef.current = analyser;
      setStatus("listening");
    } catch {
      setError("Não consegui acessar o microfone. Verifique a permissão do navegador.");
      setStatus("idle");
    }
  };

  const stopListening = (cancel = false) => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") { setStatus("idle"); return; }
    recorder.onstop = async () => {
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
      recorderRef.current = null;
      if (cancel) { setStatus("idle"); return; }
      mark("mic_stop");
      await transcribeAndAsk(blob);
    };
    recorder.stop();
  };

  const transcribeAndAsk = async (blob: Blob) => {
    setStatus("thinking");
    try {
      const form = new FormData();
      form.append("audio", blob, "fala.webm");
      const res = await fetch(`${FN_BASE}/tutor-stt`, { method: "POST", headers: await authHeaders(), body: form });
      if (!res.ok) throw new Error("Não consegui entender o áudio. Tente de novo.");
      const { text } = (await res.json()) as { text?: string };
      mark("stt_done");
      const clean = (text ?? "").trim();
      if (!clean) { setStatus("idle"); setError("Não ouvi nada. Tente falar de novo."); return; }
      await ask(clean);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao transcrever.");
      setStatus("idle");
    }
  };

  const sendText = async (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setError(null);
    await ask(clean);
  };

  const fetchSpeech = (signal: AbortSignal) => async (text: string, stream: boolean): Promise<SpeechResult> => {
    const release = await acquireTts();
    try {
      const res = await fetch(`${FN_BASE}/tutor-tts`, {
        method: "POST",
        headers: { ...(await authHeaders()), "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal,
      });
      if (!res.ok) throw new Error("tts");
      if (stream) return { payload: res, release };
      const payload = await res.blob();
      release();
      return { payload };
    } catch (e) {
      release();
      throw e;
    }
  };

  const patchMessage = (id: string, patch: (message: TutorMessage) => TutorMessage) =>
    updateMessages((list) => list.map((message) => message.id === id ? patch(message) : message));

  const attachImage = (botId: string, query: string, signal: AbortSignal) => {
    searchMedicalImage(query, signal).then((img) => {
      if (img) patchMessage(botId, (message) => ({ ...message, images: [...message.images, img] }));
    }).catch(() => undefined);
  };

  const ask = async (userText: string) => {
    stopAll();
    const ctx = getContext();
    const botId = uid();
    updateMessages((list) => [...list,
      { id: uid(), role: "user", text: userText, images: [] },
      { id: botId, role: "assistant", text: "", images: [], chunks: [], streaming: true },
    ]);
    historyRef.current = [...historyRef.current, { role: "user" as const, content: userText }].slice(-MAX_HISTORY);
    conversations.set(materialId, { messages: conversations.get(materialId)?.messages ?? messages, history: historyRef.current });

    resetMarks();
    const controller = new AbortController();
    abortRef.current = controller;
    const audioContext = audioCtxRef.current;
    const queue = new AudioQueue({
      signal: controller.signal,
      enabled: () => getContext().voiceOn,
      fetchSpeech: fetchSpeech(controller.signal),
      onAudioElement: (audio) => {
        if (!audioContext || audio.dataset.tutorAnalyzed) return;
        try {
          const source = audioContext.createMediaElementSource(audio);
          const analyser = audioContext.createAnalyser();
          analyser.fftSize = 128;
          source.connect(analyser);
          analyser.connect(audioContext.destination);
          audio.dataset.tutorAnalyzed = "true";
          analyserRef.current = analyser;
        } catch {
          analyserRef.current = null;
        }
      },
      onPlaying: () => { if (!performance.getEntriesByName("tutor:first_audio", "mark").length) mark("first_audio"); setStatus("speaking"); },
      onIdle: () => { if (!controller.signal.aborted) { setStatus("idle"); report(); } },
    });
    queueRef.current = queue;
    setStatus("thinking");

    let full = "";
    let pending = "";
    let displayRemainder = "";
    let firstToken = true;
    let firstSentence = true;
    const imagesRequested = new Set<string>();

    try {
      const res = await fetch(`${FN_BASE}/tutor-chat`, {
        method: "POST",
        headers: { ...(await authHeaders()), "Content-Type": "application/json" },
        body: JSON.stringify({ messages: historyRef.current, summary: ctx.summaryText, currentSection: ctx.section, selectedText: ctx.selection }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error("O tutor não respondeu. Tente de novo.");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sse = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        sse += decoder.decode(value, { stream: true });
        let newline: number;
        while ((newline = sse.indexOf("\n")) >= 0) {
          const line = sse.slice(0, newline).trim();
          sse = sse.slice(newline + 1);
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          let delta = "";
          try { delta = JSON.parse(payload).choices?.[0]?.delta?.content ?? ""; } catch { continue; }
          if (!delta) continue;
          if (firstToken) { mark("first_token"); firstToken = false; }
          full += delta;
          pending += delta;
          const displayText = cleanForDisplay(full);
          const visiblePart = displayText.startsWith(displayRemainder) ? displayText.slice(displayRemainder.length) : displayText;
          displayRemainder = displayText;
          if (visiblePart) patchMessage(botId, (message) => ({ ...message, text: displayText, chunks: visiblePart === displayText ? [displayText] : [...(message.chunks ?? []), visiblePart] }));
          const chunk = takeSentences(pending, firstSentence);
          pending = chunk.rest;
          if (chunk.sentences.length) {
            if (firstSentence) { mark("first_sentence"); firstSentence = false; }
            chunk.sentences.forEach((sentence) => queue.enqueue(sentence));
          }
          for (const query of extractImageQueries(full)) {
            if (!imagesRequested.has(query)) { imagesRequested.add(query); attachImage(botId, query, controller.signal); }
          }
        }
      }
      const tail = takeSentences(pending, firstSentence, true);
      if (tail.sentences.length && firstSentence) mark("first_sentence");
      tail.sentences.forEach((sentence) => queue.enqueue(sentence));
      patchMessage(botId, (message) => ({ ...message, streaming: false }));
      historyRef.current = [...historyRef.current, { role: "assistant" as const, content: full }].slice(-MAX_HISTORY);
      conversations.set(materialId, { messages: conversations.get(materialId)?.messages ?? messages, history: historyRef.current });
      queue.finish();
    } catch (e) {
      patchMessage(botId, (message) => ({ ...message, streaming: false }));
      if (controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : "Algo deu errado.");
      setStatus("idle");
    }
  };

  const reset = () => {
    stopAll();
    stopListening(true);
    historyRef.current = [];
    conversations.delete(materialId);
    setMessages([]);
    setError(null);
    setStatus("idle");
  };

  return { messages, status, error, analyserRef, startListening, stopListening, sendText, stopAll, reset, warmUp, releaseWarmup };
}
