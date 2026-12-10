import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import {
  AnimatePresence,
  LayoutGroup,
  animate,
  motion,
  useDragControls,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "framer-motion";
import { Maximize2, Mic, Minus, Send, Sparkles, Square, Volume2, VolumeX, X, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { TutorContext, TutorStatus, useTutorSession } from "@/lib/tutor/useTutorSession";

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

const STATUS_LABEL: Record<TutorStatus, string> = {
  idle: "Toque no microfone para falar",
  listening: "Ouvindo você…",
  thinking: "Pensando…",
  speaking: "Falando…",
};

const shellSpring = { type: "spring" as const, stiffness: 420, damping: 36, mass: 0.9 };
const itemVariants = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0 },
};
let savedPanelPosition: { x: number; y: number } | null = null;

function useFinePointer() {
  const [fine, setFine] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(pointer: fine)");
    const update = () => setFine(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return fine;
}

export default function TutorVoz({ materialId, summaryText, section, selection }: TutorVozProps) {
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [draft, setDraft] = useState("");
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const ctxRef = useRef<TutorContext>({ summaryText, section, selection, voiceOn });
  ctxRef.current = { summaryText, section, selection, voiceOn };

  const tutor = useTutorSession(() => ctxRef.current, materialId);
  const reduceMotion = useReducedMotion();
  const finePointer = useFinePointer();
  const dragControls = useDragControls();
  const constraintsRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const panelX = useMotionValue(savedPanelPosition?.x ?? 0);
  const panelY = useMotionValue(savedPanelPosition?.y ?? 0);

  useEffect(() => {
    if (open) void tutor.warmUp();
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: reduceMotion ? "instant" : "smooth" });
  }, [tutor.messages, reduceMotion]);

  useEffect(() => () => {
    tutor.reset();
    tutor.releaseWarmup();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const listening = tutor.status === "listening";
  const isEmpty = tutor.messages.length === 0;
  const spring = reduceMotion ? { duration: 0 } : shellSpring;
  const interactiveMotion = {
    whileTap: reduceMotion ? undefined : { scale: 0.94 },
    whileHover: !reduceMotion && finePointer ? { scale: 1.04 } : undefined,
  };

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

  const handleDragEnd = (event: MouseEvent | TouchEvent | PointerEvent) => {
    setIsDragging(false);
    const panel = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const margin = 48;
    let x = panelX.get();
    let y = panelY.get();
    if (rect.left <= margin) x += margin - rect.left;
    else if (rect.right >= window.innerWidth - margin) x -= rect.right - (window.innerWidth - margin);
    if (rect.top <= margin) y += margin - rect.top;
    else if (rect.bottom >= window.innerHeight - margin) y -= rect.bottom - (window.innerHeight - margin);
    if (reduceMotion) {
      panelX.set(x);
      panelY.set(y);
    } else {
      animate(panelX, x, { ...shellSpring, type: "spring" });
      animate(panelY, y, { ...shellSpring, type: "spring" });
    }
    savedPanelPosition = { x, y };
  };

  return (
    <LayoutGroup id="tutor-voz">
      <AnimatePresence mode="popLayout">
        {!open && (
          <motion.button
            key="trigger"
            type="button"
            layoutId="tutor-shell"
            onClick={() => setOpen(true)}
            initial={reduceMotion ? false : { opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.94 }}
            transition={spring}
            style={{ borderRadius: 999 }}
            className="fixed bottom-6 right-6 z-[60] flex items-center gap-2 border border-white/60 bg-white/70 px-4 py-3 text-sm font-semibold text-slate-800 shadow-[0_1px_1px_rgba(0,0,0,0.04),0_24px_64px_-16px_rgba(15,23,42,0.35)] backdrop-blur-2xl backdrop-saturate-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-white/10 dark:bg-zinc-900/70 dark:text-zinc-100"
            aria-label="Abrir o tutor de voz"
            {...interactiveMotion}
          >
            <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-b from-sky-400 to-indigo-600 text-white">
              <Mic className="h-3.5 w-3.5" />
            </span>
            Tutor
          </motion.button>
        )}
      </AnimatePresence>

      <div ref={constraintsRef} className="pointer-events-none fixed inset-0 z-[60]" />

      <AnimatePresence mode="popLayout">
        {open && (
          <motion.div
            key="panel"
            layout
            layoutId="tutor-shell"
            drag
            dragListener={false}
            dragControls={dragControls}
            dragConstraints={constraintsRef}
            dragMomentum={!reduceMotion}
            dragTransition={{ power: 0.2, timeConstant: 180, bounceStiffness: 500, bounceDamping: 40 }}
            dragElastic={0.02}
            onDragStart={() => setIsDragging(true)}
            onDragEnd={handleDragEnd}
            whileDrag={reduceMotion ? undefined : { scale: 1.015 }}
            initial={reduceMotion ? false : { opacity: 0.96 }}
            animate={{ opacity: 1 }}
            exit={reduceMotion ? { opacity: 1 } : { opacity: 0.96 }}
            transition={spring}
            style={{ borderRadius: 28, x: panelX, y: panelY }}
            className={cn(
              "pointer-events-auto fixed bottom-6 right-6 z-[60] flex w-[min(400px,calc(100vw-2rem))] flex-col overflow-hidden border border-white/60 bg-white/70 backdrop-blur-2xl backdrop-saturate-150 shadow-[0_1px_1px_rgba(0,0,0,0.04),0_24px_64px_-16px_rgba(15,23,42,0.35)] dark:border-white/10 dark:bg-zinc-900/70",
              isDragging && "shadow-[0_1px_1px_rgba(0,0,0,0.04),0_24px_64px_-16px_rgba(15,23,42,0.45)]",
            )}
            role="dialog"
            aria-label="Tutor de voz"
          >
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 rounded-[28px] ring-1 ring-inset ring-white/50 dark:ring-white/10" />
            <motion.div
              initial="hidden"
              animate="show"
              variants={{ show: { transition: reduceMotion ? { duration: 0, staggerChildren: 0 } : { delayChildren: 0.06, staggerChildren: 0.04 } } }}
            >
              <motion.header
                variants={itemVariants}
                transition={spring}
                onPointerDown={(event) => dragControls.start(event)}
                className={cn(
                  "flex select-none items-center justify-between gap-3 px-5 active:cursor-grabbing",
                  minimized ? "cursor-grab py-2.5" : "cursor-grab pb-2 pt-4",
                )}
              >
                <div className="flex min-w-0 items-center gap-3">
                  {minimized ? (
                    <MiniOrb status={tutor.status} analyserRef={tutor.analyserRef} reduceMotion={reduceMotion} />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-sky-400 to-indigo-600 text-white shadow-md">
                      <Sparkles className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold leading-tight tracking-tight text-slate-900 dark:text-zinc-100">{minimized ? STATUS_LABEL[tutor.status] : "Tutor de estudo"}</p>
                    {!minimized && (
                      <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-zinc-400">
                        <span className={cn("h-1.5 w-1.5 rounded-full", listening && "animate-pulse bg-rose-500", tutor.status === "thinking" && "animate-pulse bg-amber-500", tutor.status === "speaking" && "bg-emerald-500", tutor.status === "idle" && "bg-slate-300")} />
                        {STATUS_LABEL[tutor.status]}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <IconButton label={voiceOn ? "Desligar voz" : "Ligar voz"} onClick={() => { setVoiceOn((value) => !value); if (voiceOn) tutor.stopAll(); }} {...interactiveMotion}>
                    {voiceOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                  </IconButton>
                  <IconButton label={minimized ? "Expandir" : "Minimizar"} onClick={() => setMinimized((value) => !value)} {...interactiveMotion}>
                    {minimized ? <Maximize2 className="h-4 w-4" /> : <Minus className="h-4 w-4" />}
                  </IconButton>
                  <IconButton label="Fechar" onClick={() => { tutor.stopAll(); tutor.releaseWarmup(); setOpen(false); }} {...interactiveMotion}>
                    <X className="h-4 w-4" />
                  </IconButton>
                </div>
              </motion.header>

              <AnimatePresence initial={false}>
                {!minimized && (
                  <motion.div
                    key="body"
                    layout
                    variants={itemVariants}
                    initial="hidden"
                    animate="show"
                    exit="hidden"
                    transition={spring}
                    className="flex min-h-0 flex-col"
                  >
                    {section && (
                      <div className="mx-5 mb-2 truncate rounded-full bg-slate-900/5 px-3 py-1 text-xs text-slate-600 dark:bg-white/5 dark:text-zinc-300">
                        Lendo agora: <span className="font-medium">{section}</span>
                      </div>
                    )}

                    <div ref={scrollRef} className="minimal-scroll tutor-conversation-fade flex max-h-[42vh] min-h-[120px] flex-col gap-3 overflow-y-auto px-5 py-2">
                      {isEmpty && (
                        <div className="flex flex-col gap-3 py-4">
                          <p className="text-[15px] leading-relaxed text-slate-600 dark:text-zinc-300">
                            Fale comigo sobre o que você está lendo. Posso explicar de forma simples, resumir ou dizer o que mais importa.
                          </p>
                          <motion.div
                            className="flex flex-wrap gap-2"
                            initial="hidden"
                            animate="show"
                            variants={{ show: { transition: reduceMotion ? { duration: 0, staggerChildren: 0 } : { staggerChildren: 0.05 } } }}
                          >
                            {QUICK_PROMPTS.map((prompt) => (
                              <motion.button
                                key={prompt.label}
                                type="button"
                                variants={itemVariants}
                                transition={spring}
                                onClick={() => void tutor.sendText(prompt.text)}
                                className="rounded-full border border-slate-200 bg-white/80 px-3 py-1.5 text-xs font-medium text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-white/10 dark:bg-white/5 dark:text-zinc-200"
                                {...interactiveMotion}
                              >
                                {prompt.label}
                              </motion.button>
                            ))}
                          </motion.div>
                        </div>
                      )}

                      {tutor.messages.map((message, index) => {
                        const isLastBot = message.role === "assistant" && index === tutor.messages.length - 1;
                        const waiting = isLastBot && tutor.status === "thinking" && !message.text;
                        return (
                          <motion.div
                            key={message.id}
                            initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={spring}
                            className={cn("flex flex-col gap-2", message.role === "user" ? "items-end" : "items-start")}
                          >
                            {(message.text || waiting) && (
                              <div className={cn(
                                "max-w-[88%] whitespace-pre-line rounded-[20px] px-4 py-2.5 text-[15px] leading-relaxed",
                                message.role === "user"
                                  ? "rounded-br-[6px] bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-md"
                                  : "rounded-bl-[6px] bg-white/80 text-slate-800 shadow-sm dark:bg-white/10 dark:text-zinc-100",
                              )}>
                                {waiting ? <TypingDots /> : <StreamText chunks={message.chunks ?? [message.text]} showCaret={Boolean(message.streaming)} />}
                              </div>
                            )}
                            {message.images.map((image) => (
                              <motion.button
                                key={image.full}
                                type="button"
                                onClick={() => setZoomUrl(image.full)}
                                className="group max-w-[88%] overflow-hidden rounded-2xl border border-white/60 bg-white shadow-sm dark:border-white/10"
                                aria-label={`Ampliar imagem: ${image.title}`}
                                initial={reduceMotion ? false : { opacity: 0, scale: 0.96 }}
                                animate={{ opacity: 1, scale: 1 }}
                                transition={spring}
                                {...interactiveMotion}
                              >
                                <motion.img layoutId={`tutor-image-${image.full}`} src={image.thumb} alt={image.title} loading="lazy" className="max-h-44 w-full bg-white object-contain p-2" />
                                <span className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-slate-500">
                                  <span className="truncate">{image.title}</span>
                                  <Maximize2 className="h-3 w-3 shrink-0 opacity-0 transition group-hover:opacity-100" />
                                </span>
                              </motion.button>
                            ))}
                          </motion.div>
                        );
                      })}
                    </div>

                    <AnimatePresence>
                      {tutor.error && (
                        <motion.p
                          key={tutor.error}
                          role="alert"
                          initial={reduceMotion ? false : { opacity: 0 }}
                          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, x: [0, -6, 6, -4, 4, 0] }}
                          transition={reduceMotion ? { duration: 0 } : { duration: 0.32 }}
                          className="mx-5 mb-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                        >
                          {tutor.error}
                        </motion.p>
                      )}
                    </AnimatePresence>

                    <motion.footer variants={itemVariants} transition={spring} className="flex flex-col items-center gap-3 border-t border-slate-900/5 px-5 pb-5 pt-4 dark:border-white/5">
                      <div className="flex w-full items-center gap-2">
                        <input
                          value={draft}
                          onChange={(event) => setDraft(event.target.value)}
                          onKeyDown={(event) => { if (event.key === "Enter") submitDraft(); }}
                          placeholder="Ou digite sua pergunta"
                          maxLength={600}
                          className="h-10 min-w-0 flex-1 rounded-full border border-slate-200 bg-white/80 px-4 text-sm text-slate-800 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-white/10 dark:bg-white/5 dark:text-zinc-100"
                          aria-label="Digitar pergunta"
                        />
                        <IconButton label="Enviar" onClick={submitDraft} disabled={!draft.trim()} {...interactiveMotion}>
                          <Send className="h-4 w-4" />
                        </IconButton>
                      </div>

                      <div className="relative flex h-16 items-center justify-center">
                        {listening && (
                          <div className="absolute left-0 flex items-center gap-2">
                            <IconButton label="Cancelar gravação" onClick={() => tutor.stopListening(true)} {...interactiveMotion}>
                              <X className="h-4 w-4" />
                            </IconButton>
                          </div>
                        )}
                        <Orb status={tutor.status} analyserRef={tutor.analyserRef} onClick={handleMic} reduceMotion={reduceMotion} />
                        {tutor.status === "speaking" && (
                          <motion.button
                            type="button"
                            onClick={() => tutor.stopAll()}
                            className="absolute right-0 flex min-h-11 items-center gap-1.5 rounded-full bg-slate-900/5 px-3 py-1.5 text-xs font-medium text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:bg-white/5 dark:text-zinc-200"
                            {...interactiveMotion}
                          >
                            <Square className="h-3 w-3 fill-current" /> Parar
                          </motion.button>
                        )}
                        {!listening && tutor.messages.length > 0 && tutor.status !== "speaking" && (
                          <motion.button
                            type="button"
                            onClick={() => tutor.reset()}
                            className="absolute right-0 flex h-11 w-11 items-center justify-center rounded-full text-xs text-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-zinc-400"
                            aria-label="Limpar conversa"
                            {...interactiveMotion}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </motion.button>
                        )}
                      </div>
                    </motion.footer>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {zoomUrl && (
          <motion.div
            key="zoom"
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0 }}
            transition={spring}
            onClick={() => setZoomUrl(null)}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 p-6"
          >
            <motion.img
              layoutId={`tutor-image-${zoomUrl}`}
              src={zoomUrl}
              alt=""
              transition={spring}
              className="max-h-full max-w-full rounded-2xl bg-white object-contain p-3 shadow-2xl"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </LayoutGroup>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
  whileTap,
  whileHover,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
  whileTap?: { scale: number };
  whileHover?: { scale: number };
}) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      whileTap={whileTap}
      whileHover={whileHover}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-900/5 hover:text-slate-800 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-zinc-100"
    >
      {children}
    </motion.button>
  );
}

function useAudioLevel(analyserRef: MutableRefObject<AnalyserNode | null>, active: boolean, reduceMotion: boolean | null) {
  const raw = useMotionValue(0);
  const level = useSpring(raw, { stiffness: 300, damping: 20, skipInitialAnimation: Boolean(reduceMotion) });

  useEffect(() => {
    if (!active || reduceMotion) {
      raw.set(0);
      return;
    }
    const data = new Uint8Array(64);
    let raf = 0;
    const tick = () => {
      const analyser = analyserRef.current;
      if (analyser) {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const value of data) sum += ((value - 128) / 128) ** 2;
        const next = Math.min(1, Math.sqrt(sum / data.length) * 4);
        raw.set(reduceMotion ? next : raw.get() + (next - raw.get()) * 0.18);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [active, analyserRef, raw, reduceMotion]);

  return level;
}

function Orb({
  status,
  analyserRef,
  onClick,
  reduceMotion,
}: {
  status: TutorStatus;
  analyserRef: MutableRefObject<AnalyserNode | null>;
  onClick: () => void;
  reduceMotion: boolean | null;
}) {
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const level = useAudioLevel(analyserRef, status === "listening" || status === "speaking", reduceMotion);
  const ringScale = useTransform(level, [0, 1], [1, 1.35]);
  const ringOpacity = useTransform(level, [0, 1], [0.2, 0.58]);
  const listening = status === "listening";

  useEffect(() => {
    if (!listening || reduceMotion) return;
    const data = new Uint8Array(64);
    let raf = 0;
    const loop = () => {
      const analyser = analyserRef.current;
      if (analyser) {
        analyser.getByteFrequencyData(data);
        barRefs.current.forEach((bar, index) => {
          if (!bar) return;
          const value = data[(index + 1) * 4] / 255;
          bar.style.transform = `scaleY(${0.2 + value * 1.4})`;
        });
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [listening, analyserRef, reduceMotion]);

  const color = status === "listening"
    ? "from-rose-500 to-rose-600"
    : status === "thinking"
      ? "from-amber-400 to-orange-500"
      : status === "speaking"
        ? "from-emerald-400 to-teal-600"
        : "from-sky-400 to-indigo-600";

  return (
    <motion.button
      type="button"
      onClick={onClick}
      aria-label={listening ? "Enviar fala" : "Falar"}
      animate={status === "idle" && !reduceMotion ? { scale: [1, 1.03, 1] } : { scale: 1 }}
      transition={status === "idle" && !reduceMotion ? { duration: 3.2, ease: "easeInOut", repeat: Infinity } : { duration: 0 }}
      whileTap={reduceMotion ? undefined : { scale: 0.94 }}
      whileHover={!reduceMotion ? { scale: 1.04 } : undefined}
      className={cn("relative flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-b text-white shadow-[0_12px_32px_-6px_rgba(79,70,229,0.5)] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2", color)}
    >
      {(status === "listening" || status === "speaking") && !reduceMotion && (
        <motion.span
          aria-hidden
          className={cn("absolute inset-0 -z-10 rounded-full", status === "listening" ? "bg-rose-400" : "bg-emerald-400")}
          style={{ scale: ringScale, opacity: ringOpacity, willChange: "transform, opacity" }}
        />
      )}
      <AnimatePresence mode="popLayout" initial={false}>
        {status === "listening" ? (
          <motion.span key="listening" initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduceMotion ? 0 : 0.18 }} className="flex h-5 items-end gap-[3px]" aria-hidden>
            {[0, 1, 2, 3, 4].map((index) => (
              <span key={index} ref={(element) => { barRefs.current[index] = element; }} className="h-full w-[3px] origin-bottom rounded-full bg-white" style={{ transform: "scaleY(0.2)" }} />
            ))}
          </motion.span>
        ) : status === "thinking" ? (
          <motion.span key="thinking" initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1, rotate: reduceMotion ? 0 : 360 }} exit={{ opacity: 0 }} transition={reduceMotion ? { duration: 0 } : { opacity: { duration: 0.18 }, rotate: { duration: 1.4, ease: "linear", repeat: Infinity } }} className="absolute inset-[9px] rounded-full" style={{ backgroundImage: "conic-gradient(from 0deg, transparent 0deg, rgba(255,255,255,.95) 120deg, transparent 245deg)" }} />
        ) : status === "speaking" ? (
          <motion.span key="speaking" initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduceMotion ? 0 : 0.18 }} className="flex items-end gap-[3px]" aria-hidden>
            {[0, 1, 2].map((index) => <span key={index} className="h-2 w-1 rounded-full bg-white/90" />)}
          </motion.span>
        ) : (
          <motion.span key="idle" initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduceMotion ? 0 : 0.18 }}><Mic className="h-6 w-6" /></motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

function MiniOrb({ status, analyserRef, reduceMotion }: { status: TutorStatus; analyserRef: MutableRefObject<AnalyserNode | null>; reduceMotion: boolean | null }) {
  const level = useAudioLevel(analyserRef, status === "speaking", reduceMotion);
  const scale = useTransform(level, [0, 1], [1, 1.22]);
  const color = status === "listening" ? "from-rose-500 to-rose-600" : status === "thinking" ? "from-amber-400 to-orange-500" : status === "speaking" ? "from-emerald-400 to-teal-600" : "from-sky-400 to-indigo-600";
  return <motion.span aria-hidden className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-b text-white", color)} style={{ scale: reduceMotion ? 1 : scale }}>{status === "idle" ? <Mic className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}</motion.span>;
}

function StreamText({ chunks, showCaret }: { chunks: string[]; showCaret: boolean }) {
  return (
    <>
      {chunks.map((chunk, index) => <span key={index} className="tutor-chunk">{chunk}</span>)}
      {showCaret && <span className="tutor-caret" aria-hidden />}
    </>
  );
}

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-1" aria-label="Pensando">
      {[0, 1, 2].map((index) => <span key={index} className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" style={{ animationDelay: `${index * 0.15}s` }} />)}
    </span>
  );
}
