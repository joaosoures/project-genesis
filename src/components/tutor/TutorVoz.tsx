import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { AnimatePresence, motion, useDragControls, useReducedMotion } from "framer-motion";
import { Maximize2, Mic, Minus, Send, Sparkles, Square, Volume2, VolumeX, X, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { TutorContext, useTutorSession } from "@/lib/tutor/useTutorSession";

interface TutorVozProps {
  materialId: string;
  /** Resumo já convertido em texto puro (sanitizeHtmlToCleanText). */
  summaryText: string;
  /** Título da seção que o aluno está lendo agora. */
  section: string;
  /** Trecho que o aluno selecionou, se houver. */
  selection: string;
}

const QUICK_PROMPTS = [
  { label: "Resumo em 3 passos", text: "Me faz um resumo rápido desta seção em 3 passos." },
  { label: "Como isso cai?", text: "Como isso costuma cair na prova? Seja objetivo." },
  { label: "Explica mais simples", text: "Explica isso de forma bem simples, como se eu tivesse 10 anos." },
];

const STATUS_LABEL = {
  idle: "Toque no microfone para falar",
  listening: "Ouvindo você…",
  thinking: "Pensando…",
  speaking: "Falando…",
} as const;

export default function TutorVoz({ materialId, summaryText, section, selection }: TutorVozProps) {
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [draft, setDraft] = useState("");
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);

  // A sessão sempre lê o contexto mais recente sem recriar callbacks
  const ctxRef = useRef<TutorContext>({ summaryText, section, selection, voiceOn });
  ctxRef.current = { summaryText, section, selection, voiceOn };

  const tutor = useTutorSession(() => ctxRef.current, materialId);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (open) void tutor.warmUp();
  }, [open]);

  const dragControls = useDragControls();
  const constraintsRef = useRef<HTMLDivElement>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [tutor.messages]);

  // Fecha a sessão de áudio ao desmontar a página
  useEffect(() => () => {
    tutor.reset();
    tutor.releaseWarmup();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const listening = tutor.status === "listening";
  const isEmpty = tutor.messages.length === 0;

  const handleMic = () => {
    if (listening) tutor.stopListening(false);
    else void tutor.startListening();
  };

  const submitDraft = () => {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    void tutor.sendText(text);
  };

  const spring = reduceMotion ? { duration: 0 } : { type: "spring" as const, stiffness: 380, damping: 34 };

  return (
    <>
      {/* Gatilho flutuante */}
      <AnimatePresence>
        {!open && (
          <motion.button
            key="trigger"
            type="button"
            onClick={() => setOpen(true)}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={spring}
            className="fixed bottom-6 right-6 z-[60] flex items-center gap-2 rounded-full border border-white/60 bg-white/70 px-4 py-3 text-sm font-semibold text-slate-800 shadow-[0_12px_40px_-12px_rgba(15,23,42,0.35)] backdrop-blur-xl transition hover:scale-[1.03] active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-white/10 dark:bg-zinc-900/70 dark:text-zinc-100"
            aria-label="Abrir o tutor de voz"
          >
            <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-b from-sky-400 to-indigo-600 text-white">
              <Mic className="h-3.5 w-3.5" />
            </span>
            Tutor
          </motion.button>
        )}
      </AnimatePresence>

      {/* Área de arraste: limita o modal à tela */}
      <div ref={constraintsRef} className="pointer-events-none fixed inset-0 z-[60]" />

      <AnimatePresence>
        {open && (
          <motion.div
            key="panel"
            drag
            dragListener={false}
            dragControls={dragControls}
            dragConstraints={constraintsRef}
            dragMomentum={false}
            dragElastic={0.02}
            initial={{ opacity: 0, scale: 0.94, y: 24 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 24 }}
            transition={spring}
            className="pointer-events-auto fixed bottom-6 right-6 z-[60] flex w-[min(400px,calc(100vw-2rem))] flex-col overflow-hidden rounded-[28px] border border-white/60 bg-white/70 shadow-[0_30px_80px_-20px_rgba(15,23,42,0.45)] backdrop-blur-2xl backdrop-saturate-150 dark:border-white/10 dark:bg-zinc-900/75"
            role="dialog"
            aria-label="Tutor de voz"
          >
            {/* Cabeçalho: arrastável */}
            <div
              onPointerDown={(e) => dragControls.start(e)}
              className="flex cursor-grab select-none items-center justify-between gap-3 px-5 pb-2 pt-4 active:cursor-grabbing"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-sky-400 to-indigo-600 text-white shadow-md">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold leading-tight text-slate-900 dark:text-zinc-100">Tutor de estudo</p>
                  <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-zinc-400">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        listening && "animate-pulse bg-rose-500",
                        tutor.status === "thinking" && "animate-pulse bg-amber-500",
                        tutor.status === "speaking" && "bg-emerald-500",
                        tutor.status === "idle" && "bg-slate-300",
                      )}
                    />
                    {STATUS_LABEL[tutor.status]}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <IconButton label={voiceOn ? "Desligar voz" : "Ligar voz"} onClick={() => { setVoiceOn((v) => !v); if (voiceOn) tutor.stopAll(); }}>
                  {voiceOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                </IconButton>
                <IconButton label={minimized ? "Expandir" : "Minimizar"} onClick={() => setMinimized((m) => !m)}>
                  {minimized ? <Maximize2 className="h-4 w-4" /> : <Minus className="h-4 w-4" />}
                </IconButton>
                <IconButton label="Fechar" onClick={() => { tutor.stopAll(); tutor.releaseWarmup(); setOpen(false); }}>
                  <X className="h-4 w-4" />
                </IconButton>
              </div>
            </div>

            <AnimatePresence initial={false}>
              {!minimized && (
                <motion.div
                  key="body"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={reduceMotion ? { duration: 0 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  className="flex min-h-0 flex-col"
                >
                  {section && (
                    <div className="mx-5 mb-2 truncate rounded-full bg-slate-900/5 px-3 py-1 text-xs text-slate-600 dark:bg-white/5 dark:text-zinc-300">
                      Lendo agora: <span className="font-medium">{section}</span>
                    </div>
                  )}

                  {/* Conversa */}
                  <div ref={scrollRef} className="flex max-h-[42vh] min-h-[120px] flex-col gap-3 overflow-y-auto px-5 py-2 scroll-smooth">
                    {isEmpty && (
                      <div className="flex flex-col gap-3 py-4">
                        <p className="text-sm leading-relaxed text-slate-600 dark:text-zinc-300">
                          Fale comigo sobre o que você está lendo. Posso explicar de forma simples, resumir ou dizer o que mais importa.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {QUICK_PROMPTS.map((p) => (
                            <button
                              key={p.label}
                              type="button"
                              onClick={() => void tutor.sendText(p.text)}
                              className="rounded-full border border-slate-200 bg-white/80 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-sky-300 hover:text-sky-700 active:scale-[0.97] dark:border-white/10 dark:bg-white/5 dark:text-zinc-200"
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {tutor.messages.map((m, i) => {
                      const isLastBot = m.role === "assistant" && i === tutor.messages.length - 1;
                      const waiting = isLastBot && tutor.status === "thinking" && !m.text;
                      return (
                        <motion.div
                          key={m.id}
                          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.22 }}
                          className={cn("flex flex-col gap-2", m.role === "user" ? "items-end" : "items-start")}
                        >
                          {(m.text || waiting) && (
                            <div
                              className={cn(
                                "max-w-[88%] whitespace-pre-line rounded-[20px] px-4 py-2.5 text-[15px] leading-relaxed",
                                m.role === "user"
                                  ? "rounded-br-md bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-md"
                                  : "rounded-bl-md bg-white/80 text-slate-800 shadow-sm dark:bg-white/10 dark:text-zinc-100",
                              )}
                            >
                              {waiting ? <TypingDots /> : m.text}
                            </div>
                          )}
                          {m.images.map((img) => (
                            <button
                              key={img.full}
                              type="button"
                              onClick={() => setZoomUrl(img.full)}
                              className="group max-w-[88%] overflow-hidden rounded-2xl border border-white/60 bg-white shadow-sm transition hover:shadow-md dark:border-white/10"
                              aria-label={`Ampliar imagem: ${img.title}`}
                            >
                              <img src={img.thumb} alt={img.title} loading="lazy" className="max-h-44 w-full object-contain bg-white p-2" />
                              <span className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-slate-500">
                                <span className="truncate">{img.title}</span>
                                <Maximize2 className="h-3 w-3 shrink-0 opacity-0 transition group-hover:opacity-100" />
                              </span>
                            </button>
                          ))}
                        </motion.div>
                      );
                    })}
                  </div>

                  {tutor.error && (
                    <p role="alert" className="mx-5 mb-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                      {tutor.error}
                    </p>
                  )}

                  {/* Rodapé: voz + texto */}
                  <div className="flex flex-col items-center gap-3 border-t border-slate-900/5 px-5 pb-5 pt-4 dark:border-white/5">
                    <div className="flex w-full items-center gap-2">
                      <input
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") submitDraft(); }}
                        placeholder="Ou digite sua pergunta"
                        maxLength={600}
                        className="h-10 min-w-0 flex-1 rounded-full border border-slate-200 bg-white/80 px-4 text-sm text-slate-800 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-white/10 dark:bg-white/5 dark:text-zinc-100"
                        aria-label="Digitar pergunta"
                      />
                      <IconButton label="Enviar" onClick={submitDraft} disabled={!draft.trim()}>
                        <Send className="h-4 w-4" />
                      </IconButton>
                    </div>

                    <div className="relative flex h-16 items-center justify-center">
                      {listening && (
                        <div className="absolute left-0 flex items-center gap-2">
                          <IconButton label="Cancelar gravação" onClick={() => tutor.stopListening(true)}>
                            <X className="h-4 w-4" />
                          </IconButton>
                        </div>
                      )}
                      <Orb listening={listening} analyserRef={tutor.analyserRef} onClick={handleMic} />
                      {tutor.status === "speaking" && (
                        <button
                          type="button"
                          onClick={() => tutor.stopAll()}
                          className="absolute right-0 flex items-center gap-1.5 rounded-full bg-slate-900/5 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-900/10 dark:bg-white/5 dark:text-zinc-200"
                        >
                          <Square className="h-3 w-3 fill-current" /> Parar
                        </button>
                      )}
                      {!listening && tutor.messages.length > 0 && tutor.status !== "speaking" && (
                        <button
                          type="button"
                          onClick={() => tutor.reset()}
                          className="absolute right-0 flex items-center gap-1.5 rounded-full px-2 py-1.5 text-xs text-slate-500 transition hover:text-slate-800 dark:text-zinc-400"
                          aria-label="Limpar conversa"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Ampliar imagem */}
      <AnimatePresence>
        {zoomUrl && (
          <motion.div
            key="zoom"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setZoomUrl(null)}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 p-6 backdrop-blur-md"
          >
            <img src={zoomUrl} alt="" className="max-h-full max-w-full rounded-2xl bg-white object-contain p-3 shadow-2xl" />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-900/5 hover:text-slate-800 active:scale-95 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-zinc-100"
    >
      {children}
    </button>
  );
}

/** Botão principal. Ao gravar, as barras acompanham o volume real do microfone. */
function Orb({
  listening,
  analyserRef,
  onClick,
}: {
  listening: boolean;
  analyserRef: MutableRefObject<AnalyserNode | null>;
  onClick: () => void;
}) {
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    if (!listening) return;
    const data = new Uint8Array(64);
    let raf = 0;
    const loop = () => {
      const analyser = analyserRef.current;
      if (analyser) {
        analyser.getByteFrequencyData(data);
        barRefs.current.forEach((bar, i) => {
          if (!bar) return;
          const v = data[(i + 1) * 4] / 255;
          bar.style.transform = `scaleY(${0.2 + v * 1.4})`;
        });
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [listening, analyserRef]);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={listening ? "Enviar fala" : "Falar"}
      className={cn(
        "relative flex h-14 w-14 items-center justify-center rounded-full text-white transition active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2",
        listening
          ? "bg-gradient-to-b from-rose-500 to-rose-600 shadow-[0_12px_32px_-6px_rgba(244,63,94,0.7)]"
          : "bg-gradient-to-b from-sky-400 to-indigo-600 shadow-[0_12px_32px_-6px_rgba(79,70,229,0.7)] hover:scale-[1.04]",
      )}
    >
      {listening ? (
        <span className="flex h-5 items-end gap-[3px]" aria-hidden>
          {[0, 1, 2, 3, 4].map((i) => (
            <span
              key={i}
              ref={(el) => (barRefs.current[i] = el)}
              className="h-full w-[3px] origin-bottom rounded-full bg-white transition-transform duration-75"
              style={{ transform: "scaleY(0.2)" }}
            />
          ))}
        </span>
      ) : (
        <Mic className="h-6 w-6" />
      )}
      {listening && <span className="absolute inset-0 -z-10 animate-ping rounded-full bg-rose-400/40" aria-hidden />}
    </button>
  );
}

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-1" aria-label="Pensando">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400"
          style={{ animationDelay: `${i * 0.15}s` }}
        />
      ))}
    </span>
  );
}
