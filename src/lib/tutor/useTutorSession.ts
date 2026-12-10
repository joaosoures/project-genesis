import { useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AudioQueue } from "./audioQueue";
import { cleanForDisplay, extractImageQueries, takeSentences } from "./sentenceChunker";
import { MedicalImage, searchMedicalImage } from "./medicalImage";

export type TutorStatus = "idle" | "listening" | "thinking" | "speaking";

export interface TutorMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  images: MedicalImage[];
}

export interface TutorContext {
  summaryText: string;   // resumo já sanitizado (texto puro)
  section: string;       // título que o aluno está lendo
  selection: string;     // trecho selecionado
  voiceOn: boolean;
}

const FN_BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;
const ANON_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
const MAX_HISTORY = 12;

const uid = () => Math.random().toString(36).slice(2, 10);

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  return {
    Authorization: `Bearer ${data.session?.access_token ?? ""}`,
    apikey: ANON_KEY,
  };
}

/**
 * Sessão do tutor: microfone, transcrição, streaming da resposta e voz.
 * Fala do aluno interrompe a voz e a resposta anterior na hora (barge-in).
 */
export function useTutorSession(getContext: () => TutorContext) {
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [status, setStatus] = useState<TutorStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const queueRef = useRef<AudioQueue | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const historyRef = useRef<{ role: "user" | "assistant"; content: string }[]>([]);
  /** Analyser do microfone, lido pelo componente para animar as ondas. */
  const analyserRef = useRef<AnalyserNode | null>(null);

  const patchMessage = (id: string, patch: (m: TutorMessage) => TutorMessage) =>
    setMessages((list) => list.map((m) => (m.id === id ? patch(m) : m)));

  /** Para a voz e a geração em andamento. */
  const stopAll = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    queueRef.current?.stop();
    queueRef.current = null;
  };

  const releaseMic = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void audioCtxRef.current?.close();
    audioCtxRef.current = null;
    analyserRef.current = null;
    recorderRef.current = null;
  };

  const startListening = async () => {
    setError(null);
    stopAll(); // barge-in: a fala do aluno tem prioridade
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Seu navegador não permite usar o microfone.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : undefined;
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.start(250);
      recorderRef.current = recorder;

      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      ctx.createMediaStreamSource(stream).connect(analyser);
      analyserRef.current = analyser;

      setStatus("listening");
    } catch {
      releaseMic();
      setError("Não consegui acessar o microfone. Verifique a permissão do navegador.");
      setStatus("idle");
    }
  };

  /** Encerra a gravação. Com cancel = true, descarta o áudio. */
  const stopListening = (cancel = false) => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      releaseMic();
      setStatus("idle");
      return;
    }
    recorder.onstop = async () => {
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
      releaseMic();
      if (cancel) {
        setStatus("idle");
        return;
      }
      await transcribeAndAsk(blob);
    };
    recorder.stop();
  };

  const transcribeAndAsk = async (blob: Blob) => {
    setStatus("thinking");
    try {
      const form = new FormData();
      form.append("audio", blob, "fala.webm");
      const res = await fetch(`${FN_BASE}/tutor-stt`, {
        method: "POST",
        headers: await authHeaders(),
        body: form,
      });
      if (!res.ok) throw new Error("Não consegui entender o áudio. Tente de novo.");
      const { text } = (await res.json()) as { text?: string };
      const clean = (text ?? "").trim();
      if (!clean) {
        setStatus("idle");
        setError("Não ouvi nada. Tente falar de novo.");
        return;
      }
      await ask(clean);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao transcrever.");
      setStatus("idle");
    }
  };

  /** Envia um texto (digitado ou transcrito) e transmite a resposta. */
  const sendText = async (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setError(null);
    await ask(clean);
  };

  const fetchSpeech = (signal: AbortSignal) => async (text: string) => {
    const res = await fetch(`${FN_BASE}/tutor-tts`, {
      method: "POST",
      headers: { ...(await authHeaders()), "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal,
    });
    if (!res.ok) throw new Error("tts");
    return res.blob();
  };

  const attachImage = (botId: string, query: string, signal: AbortSignal) => {
    searchMedicalImage(query, signal)
      .then((img) => {
        if (img) patchMessage(botId, (m) => ({ ...m, images: [...m.images, img] }));
      })
      .catch(() => {
        /* imagem é opcional: falha silenciosa */
      });
  };

  const ask = async (userText: string) => {
    stopAll();
    const ctx = getContext();
    const botId = uid();

    setMessages((list) => [
      ...list,
      { id: uid(), role: "user", text: userText, images: [] },
      { id: botId, role: "assistant", text: "", images: [] },
    ]);
    historyRef.current = [...historyRef.current, { role: "user", content: userText }].slice(-MAX_HISTORY);

    const controller = new AbortController();
    abortRef.current = controller;
    const queue = new AudioQueue({
      signal: controller.signal,
      enabled: () => getContext().voiceOn,
      fetchSpeech: fetchSpeech(controller.signal),
      onPlaying: () => setStatus("speaking"),
      onIdle: () => {
        if (!controller.signal.aborted) setStatus("idle");
      },
    });
    queueRef.current = queue;
    setStatus("thinking");

    let full = "";
    let pending = "";
    const imagesRequested = new Set<string>();

    try {
      const res = await fetch(`${FN_BASE}/tutor-chat`, {
        method: "POST",
        headers: { ...(await authHeaders()), "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: historyRef.current,
          summary: ctx.summaryText,
          currentSection: ctx.section,
          selectedText: ctx.selection,
        }),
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
          try {
            delta = JSON.parse(payload).choices?.[0]?.delta?.content ?? "";
          } catch {
            continue;
          }
          if (!delta) continue;

          full += delta;
          pending += delta;
          patchMessage(botId, (m) => ({ ...m, text: cleanForDisplay(full) }));

          const chunk = takeSentences(pending);
          pending = chunk.rest;
          chunk.sentences.forEach((s) => queue.enqueue(s));

          for (const q of extractImageQueries(full)) {
            if (!imagesRequested.has(q)) {
              imagesRequested.add(q);
              attachImage(botId, q, controller.signal);
            }
          }
        }
      }

      const tail = takeSentences(pending, true);
      tail.sentences.forEach((s) => queue.enqueue(s));
      historyRef.current = [...historyRef.current, { role: "assistant", content: full }].slice(-MAX_HISTORY);
      queue.finish();
    } catch (e) {
      if (controller.signal.aborted) return; // interrompido pelo aluno: silêncio
      setError(e instanceof Error ? e.message : "Algo deu errado.");
      setStatus("idle");
    }
  };

  /** Para tudo e limpa a conversa. */
  const reset = () => {
    stopAll();
    stopListening(true);
    historyRef.current = [];
    setMessages([]);
    setError(null);
    setStatus("idle");
  };

  return {
    messages,
    status,
    error,
    analyserRef,
    startListening,
    stopListening,
    sendText,
    stopAll,
    reset,
  };
}
