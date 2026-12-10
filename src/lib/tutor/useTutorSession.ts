import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AudioQueue, type SpeechResult } from "./audioQueue";
import { cleanForDisplay, extractImageQueries, takeSentences } from "./sentenceChunker";
import { MedicalImage, searchMedicalImages } from "./medicalImage";
import { mark, report, resetMarks } from "./perf";
import { createLimiter } from "./ttsLimiter";

export type TutorStatus = "idle" | "listening" | "thinking" | "speaking";

export interface TutorMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  images: MedicalImage[];
  chunks?: string[];
  streaming?: boolean;
  /** Busca de imagem: carregando ou sem resultado. */
  imageState?: "loading" | "none";
}

export type VoiceStyle = "rapida" | "expressiva";

export interface TutorContext {
  summaryText: string;
  section: string;
  selection: string;
  voiceOn: boolean;
  voice: string;
  voiceStyle: VoiceStyle;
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
const acquireTts = createLimiter(3);
/** Depois da primeira fala, junta frases até este tamanho: menos cortes, entonação mais natural. */
const SPEECH_GROUP_CHARS = 140;
const PREVIEW_TEXT = "Oi! Eu sou o seu tutor. Vamos estudar juntos? Pode perguntar o que quiser sobre o resumo.";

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
  const [paused, setPaused] = useState(false);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const previewRef = useRef<{ audio: HTMLAudioElement; controller: AbortController } | null>(null);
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

  const stopPreview = () => {
    previewRef.current?.controller.abort();
    previewRef.current?.audio.pause();
    previewRef.current = null;
    setPreviewing(null);
  };

  const stopAll = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    queueRef.current?.stop();
    queueRef.current = null;
    stopPreview();
    setPaused(false);
    setStatus((current) => (current === "listening" ? current : "idle"));
  };

  const pauseSpeech = () => {
    queueRef.current?.pause();
    if (queueRef.current?.isPaused) setPaused(true);
  };

  const resumeSpeech = () => {
    queueRef.current?.resume();
    setPaused(false);
  };

  /** Toca uma amostra da voz escolhida. */
  const previewVoice = async (voice: string, style: VoiceStyle) => {
    stopPreview();
    queueRef.current?.pause();
    const controller = new AbortController();
    setPreviewing(voice);
    try {
      const res = await fetch(`${FN_BASE}/tutor-tts`, {
        method: "POST",
        headers: { ...(await authHeaders()), "Content-Type": "application/json" },
        body: JSON.stringify({ text: PREVIEW_TEXT, voice, style }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error("tts");
      const url = URL.createObjectURL(await res.blob());
      const audio = new Audio(url);
      previewRef.current = { audio, controller };
      audio.onended = () => { URL.revokeObjectURL(url); if (previewRef.current?.audio === audio) stopPreview(); };
      await audio.play();
    } catch {
      if (!controller.signal.aborted) {
        setError("Não consegui tocar a amostra dessa voz.");
        setPreviewing(null);
      }
    }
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
        body: JSON.stringify({ text, voice: getContext().voice, style: getContext().voiceStyle }),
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
    patchMessage(botId, (message) => ({ ...message, imageState: "loading" }));
    searchMedicalImages(query, signal, 3).then((imgs) => {
      patchMessage(botId, (message) => imgs.length
        ? { ...message, images: [...message.images, ...imgs].slice(0, 3), imageState: undefined }
        : { ...message, imageState: message.images.length ? undefined : "none" });
    }).catch(() => {
      if (!signal.aborted) patchMessage(botId, (message) => ({ ...message, imageState: message.images.length ? undefined : "none" }));
    });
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
      onIdle: () => { if (!controller.signal.aborted) { setStatus("idle"); setPaused(false); report(); } },
    });
    queueRef.current = queue;
    setStatus("thinking");

    let full = "";
    let pending = "";
    let lastDisplay = "";
    let speechBuffer = "";
    const speak = (sentences: string[], flush = false) => {
      for (const sentence of sentences) {
        // A primeira fala sai sozinha (velocidade); as seguintes são agrupadas (naturalidade)
        if (firstSentence) { mark("first_sentence"); firstSentence = false; queue.enqueue(sentence); continue; }
        speechBuffer = speechBuffer ? `${speechBuffer} ${sentence}` : sentence;
        if (speechBuffer.length >= SPEECH_GROUP_CHARS || !queue.isBusy) { queue.enqueue(speechBuffer); speechBuffer = ""; }
      }
      if (flush && speechBuffer) { queue.enqueue(speechBuffer); speechBuffer = ""; }
    };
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
          if (displayText !== lastDisplay) {
            // Se o texto encolheu (a tag de imagem fechou), redesenha inteiro em vez de só acrescentar
            const appended = displayText.startsWith(lastDisplay) ? displayText.slice(lastDisplay.length) : null;
            lastDisplay = displayText;
            patchMessage(botId, (message) => ({
              ...message,
              text: displayText,
              chunks: appended === null ? [displayText] : [...(message.chunks ?? []), appended],
            }));
          }
          const chunk = takeSentences(pending, firstSentence);
          pending = chunk.rest;
          if (chunk.sentences.length) speak(chunk.sentences);
          for (const query of extractImageQueries(full)) {
            if (!imagesRequested.has(query)) { imagesRequested.add(query); attachImage(botId, query, controller.signal); }
          }
        }
      }
      const tail = takeSentences(pending, firstSentence, true);
      speak(tail.sentences, true);
      const finalText = cleanForDisplay(full);
      patchMessage(botId, (message) => ({ ...message, text: finalText, chunks: finalText === lastDisplay ? message.chunks : [finalText], streaming: false }));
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

  return {
    messages, status, error, paused, previewing, analyserRef,
    startListening, stopListening, sendText, stopAll, reset, warmUp, releaseWarmup,
    pauseSpeech, resumeSpeech, previewVoice, stopPreview,
  };
}
