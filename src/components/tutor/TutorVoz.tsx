import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useDragControls,
  useMotionValue,
  useReducedMotion,
  type Transition,
} from "framer-motion";
import { ArrowUp, Check, ChevronDown, ChevronUp, ImageOff, Maximize2, Mic, Minimize2, Pause, Play, Square, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { TutorContext, TutorStatus, useTutorSession, type VoiceStyle } from "@/lib/tutor/useTutorSession";
import type { MedicalImage } from "@/lib/tutor/medicalImage";
import { TutorGlyph } from "./TutorGlyph";
import { useRipple } from "./useRipple";
import "./tutor.css";

interface TutorVozProps {
  materialId: string;
  /** Resumo já convertido em texto puro (sanitizeHtmlToCleanText). */
  summaryText: string;
  /** Título da seção que o aluno está lendo agora. */
  section: string;
  /** Trecho que o aluno selecionou, se houver. */
  selection: string;
  /** Aberto/fechado é controlado pela página (o botão fica na pilha de Notas). */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Avisa a página do estado, para o botão da pilha animar junto. */
  onStatusChange?: (status: TutorStatus) => void;
}

const QUICK_PROMPTS = [
  { label: "Resumo em 3 passos", text: "Me faz um resumo rápido desta seção em 3 passos." },
  { label: "Como isso cai?", text: "Como isso costuma cair na prova? Seja objetivo." },
  { label: "Explica mais simples", text: "Explica isso de forma bem simples, como se eu tivesse 10 anos." },
];

const STATUS_LABEL: Record<TutorStatus, string> = {
  idle: "Toque para falar",
  listening: "Ouvindo… toque para enviar",
  thinking: "Pensando…",
  speaking: "Falando…",
};

/* ---------- Vozes ---------- */
const VOICE_OPTIONS: { id: string; label: string; kind: "Fem." | "Masc." | "Neutra" }[] = [
  { id: "george", label: "George", kind: "Masc." },
  { id: "sarah", label: "Sarah", kind: "Fem." },
  { id: "adam", label: "Adam", kind: "Masc." },
  { id: "alice", label: "Alice", kind: "Fem." },
  { id: "bella", label: "Bella", kind: "Fem." },
  { id: "bill", label: "Bill", kind: "Masc." },
  { id: "brian", label: "Brian", kind: "Masc." },
  { id: "callum", label: "Callum", kind: "Masc." },
  { id: "charlie", label: "Charlie", kind: "Masc." },
  { id: "chris", label: "Chris", kind: "Masc." },
  { id: "daniel", label: "Daniel", kind: "Masc." },
  { id: "eric", label: "Eric", kind: "Masc." },
  { id: "harry", label: "Harry", kind: "Masc." },
  { id: "jessica", label: "Jessica", kind: "Fem." },
  { id: "laura", label: "Laura", kind: "Fem." },
  { id: "liam", label: "Liam", kind: "Masc." },
  { id: "lily", label: "Lily", kind: "Fem." },
  { id: "matilda", label: "Matilda", kind: "Fem." },
  { id: "river", label: "River", kind: "Neutra" },
  { id: "roger", label: "Roger", kind: "Masc." },
  { id: "will", label: "Will", kind: "Masc." },
];
const VOICE_KEY = "tutor-voz-voice";

function loadVoicePrefs(): { voice: string; style: VoiceStyle } {
  try {
    const saved = JSON.parse(localStorage.getItem(VOICE_KEY) ?? "{}");
    return {
      voice: VOICE_OPTIONS.some((v) => v.id === saved.voice) ? saved.voice : "george",
      style: saved.style === "expressiva" ? "expressiva" : "rapida",
    };
  } catch {
    return { voice: "george", style: "rapida" };
  }
}

/* ---------- Geometria do painel ---------- */
const TOP = 60;            // abaixo do cabeçalho do leitor
const SIDE = 20;           // distância da borda direita
const EDGE = 12;           // margem mínima da tela
const STACK_RESERVE = 236; // espaço da pilha Áudio/Tutor/Notas no rodapé
const HEADER_H = 68;       // altura do painel minimizado
const MIN_W = 340;
const MAX_W = 760;
const MIN_H = 380;
const LAYOUT_KEY = "tutor-voz-layout";

interface PanelLayout { w: number; h: number; x: number; y: number }

const maxHeight = () => window.innerHeight - TOP - EDGE;
const defaultHeight = () => Math.max(MIN_H, Math.min(620, window.innerHeight - TOP - STACK_RESERVE));
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function loadLayout(): PanelLayout {
  const fallback = { w: 400, h: defaultHeight(), x: 0, y: 0 };
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return fallback;
    const saved = JSON.parse(raw) as Partial<PanelLayout>;
    return {
      w: clamp(Number(saved.w) || fallback.w, MIN_W, Math.min(MAX_W, window.innerWidth - 2 * EDGE)),
      h: clamp(Number(saved.h) || fallback.h, MIN_H, maxHeight()),
      x: Number(saved.x) || 0,
      y: Number(saved.y) || 0,
    };
  } catch {
    return fallback;
  }
}

function saveLayout(layout: PanelLayout) {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    /* storage indisponível: ignora */
  }
}

function useIsCompact() {
  const [compact, setCompact] = useState(() => window.innerWidth < 640);
  useEffect(() => {
    const onResize = () => setCompact(window.innerWidth < 640);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return compact;
}

/* ---------- Transições ---------- */
// Mola com leve overshoot: sensação "física" ao abrir
const openSpring: Transition = { type: "spring", stiffness: 320, damping: 26, mass: 0.9 };
const softSpring: Transition = { type: "spring", stiffness: 420, damping: 38 };
// Movimento reduzido: mantém os fades, troca molas por transições curtas
const calmTween: Transition = { duration: 0.22, ease: [0.22, 1, 0.36, 1] };

export default function TutorVoz({
  materialId,
  summaryText,
  section,
  selection,
  open,
  onOpenChange,
  onStatusChange,
}: TutorVozProps) {
  const [voiceOn, setVoiceOn] = useState(true);
  const [voicePrefs, setVoicePrefs] = useState(loadVoicePrefs);
  const [voiceMenu, setVoiceMenu] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [wide, setWide] = useState(false);
  const [draft, setDraft] = useState("");
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [interacting, setInteracting] = useState<null | "drag" | "ew" | "ns" | "nesw">(null);

  const ctxRef = useRef<TutorContext>({ summaryText, section, selection, voiceOn, voice: voicePrefs.voice, voiceStyle: voicePrefs.style });
  ctxRef.current = { summaryText, section, selection, voiceOn, voice: voicePrefs.voice, voiceStyle: voicePrefs.style };

  const updateVoicePrefs = (next: { voice: string; style: VoiceStyle }) => {
    setVoicePrefs(next);
    try { localStorage.setItem(VOICE_KEY, JSON.stringify(next)); } catch { /* ignora */ }
  };

  const tutor = useTutorSession(() => ctxRef.current, materialId);
  const calm = useReducedMotion() ?? false;
  const compact = useIsCompact();
  const dragControls = useDragControls();
  const constraintsRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const layoutRef = useRef<PanelLayout>(loadLayout());
  const w = useMotionValue(layoutRef.current.w);
  const h = useMotionValue(layoutRef.current.h);
  const x = useMotionValue(layoutRef.current.x);
  const y = useMotionValue(layoutRef.current.y);

  const shell = calm ? calmTween : openSpring;

  useEffect(() => onStatusChange?.(tutor.status), [tutor.status, onStatusChange]);

  useEffect(() => {
    if (open) void tutor.warmUp();
    else {
      tutor.stopAll();
      tutor.releaseWarmup();
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => {
    tutor.stopAll();
    tutor.releaseWarmup();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: calm ? "auto" : "smooth" });
  }, [tutor.messages, calm]);

  // Mantém o painel dentro da tela quando a janela muda de tamanho
  useEffect(() => {
    const onResize = () => {
      const maxW = Math.min(MAX_W, window.innerWidth - 2 * EDGE);
      w.set(clamp(w.get(), MIN_W, maxW));
      if (!minimized) h.set(clamp(h.get(), MIN_H, maxHeight()));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [minimized, w, h]);

  const persist = useCallback(() => {
    if (minimized) return;
    layoutRef.current = { w: w.get(), h: h.get(), x: x.get(), y: y.get() };
    saveLayout(layoutRef.current);
  }, [minimized, w, h, x, y]);

  /* ---------- Minimizar / ampliar ---------- */
  const toggleMinimized = () => {
    const next = !minimized;
    setMinimized(next);
    animate(h, next ? HEADER_H : layoutRef.current.h, calm ? calmTween : softSpring);
  };

  const toggleWide = () => {
    if (minimized) toggleMinimized();
    const next = !wide;
    setWide(next);
    const target = next
      ? { w: Math.min(620, window.innerWidth - 2 * EDGE), h: maxHeight() }
      : { w: 400, h: defaultHeight() };
    animate(w, target.w, calm ? calmTween : softSpring);
    animate(h, target.h, calm ? calmTween : softSpring);
    layoutRef.current = { ...layoutRef.current, ...target };
    saveLayout(layoutRef.current);
  };

  /* ---------- Redimensionar (borda esquerda, inferior e canto) ---------- */
  const startResize = (mode: "ew" | "ns" | "nesw") => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (compact || minimized) return;
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const start = { px: event.clientX, py: event.clientY, w: w.get(), h: h.get() };
    const maxW = Math.min(MAX_W, window.innerWidth - 2 * EDGE);
    setInteracting(mode);

    const onMove = (e: PointerEvent) => {
      // Ancorado no topo-direita: puxar para a esquerda alarga, para baixo aumenta
      if (mode !== "ns") w.set(clamp(start.w + (start.px - e.clientX), MIN_W, maxW));
      if (mode !== "ew") h.set(clamp(start.h + (e.clientY - start.py), MIN_H, maxHeight()));
    };
    const onUp = (e: PointerEvent) => {
      target.releasePointerCapture(e.pointerId);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
      setInteracting(null);
      setWide(false);
      persist();
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };

  /* ---------- Arrastar ---------- */
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (compact) return;
    if ((event.target as HTMLElement).closest("button")) return;
    dragControls.start(event);
  };

  const handleDragEnd = () => {
    setInteracting(null);
    persist();
  };

  /* ---------- Ações ---------- */
  const listening = tutor.status === "listening";
  const busy = tutor.status === "thinking" || tutor.status === "speaking";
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

  const toggleVoice = () => {
    if (voiceOn) tutor.stopAll();
    setVoiceOn((v) => !v);
  };

  const close = () => onOpenChange(false);

  return (
    <>
      {/* Limites do arraste */}
      <div ref={constraintsRef} className="pointer-events-none fixed inset-0 z-[180]" aria-hidden />

      {/* Escudo durante arraste/redimensionamento: o iframe do resumo não "rouba" o ponteiro */}
      {interacting && (
        <div
          className="fixed inset-0 z-[179]"
          style={{
            cursor:
              interacting === "drag" ? "grabbing" : interacting === "ew" ? "ew-resize" : interacting === "ns" ? "ns-resize" : "nesw-resize",
          }}
          aria-hidden
        />
      )}

      <AnimatePresence>
        {open && (
          <motion.section
            key="tutor-panel"
            role="dialog"
            aria-label="Tutor de voz"
            drag={!compact}
            dragListener={false}
            dragControls={dragControls}
            dragConstraints={constraintsRef}
            dragMomentum={!calm}
            dragElastic={0.04}
            dragTransition={{ power: 0.18, timeConstant: 160, bounceStiffness: 520, bounceDamping: 38 }}
            onDragStart={() => setInteracting("drag")}
            onDragEnd={handleDragEnd}
            whileDrag={calm ? undefined : { scale: 1.012 }}
            initial={calm ? { opacity: 0 } : { opacity: 0, scale: 0.86, y: 28 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: shell }}
            exit={calm ? { opacity: 0, transition: calmTween } : { opacity: 0, scale: 0.92, y: 18, transition: { duration: 0.18, ease: [0.4, 0, 1, 1] } }}
            style={
              compact
                ? { left: 8, right: 8, bottom: 8, height: "74dvh", transformOrigin: "50% 100%" }
                : { top: TOP, right: SIDE, width: w, height: h, x, y, transformOrigin: "100% 100%" }
            }
            className={cn(
              "fixed z-[180] flex flex-col overflow-hidden rounded-[28px] font-sans text-foreground",
              "border border-[hsl(var(--border)/0.8)] bg-[hsl(var(--background)/0.96)] backdrop-blur-xl backdrop-saturate-150",
              interacting === "drag"
                ? "shadow-[0_32px_80px_-20px_hsl(211_100%_11%/0.5),0_2px_8px_hsl(211_100%_11%/0.08)]"
                : "shadow-[0_24px_60px_-18px_hsl(211_100%_11%/0.35),0_2px_6px_hsl(211_100%_11%/0.06)]",
            )}
          >
            {/* Brilho de abertura */}
            {!calm && (
              <span
                aria-hidden
                className="tutor-open-glow pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(120%_70%_at_100%_100%,hsl(var(--accent)/0.45),transparent_60%)]"
              />
            )}

            {/* Cabeçalho (alça de arraste) */}
            <motion.header
              onPointerDown={startDrag}
              onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest("button")) toggleWide(); }}
              initial={calm ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0, transition: calm ? calmTween : { ...softSpring, delay: 0.06 } }}
              className={cn(
                "relative z-10 flex shrink-0 select-none items-center justify-between gap-3 px-4 pb-3 pt-4",
                !compact && "cursor-grab active:cursor-grabbing",
              )}
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[image:var(--gradient-deep)] text-white shadow-neon-blue">
                  <TutorGlyph active={tutor.status !== "idle"} className="h-5 w-5" />
                  <StatusDot status={tutor.status} />
                </span>
                <div className="min-w-0">
                  <h2 className="font-display text-[15px] font-semibold leading-tight tracking-tight">Tutor de estudo</h2>
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.p
                      key={tutor.paused ? "paused" : tutor.status}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16 }}
                      className="truncate text-xs text-muted-foreground"
                    >
                      {tutor.paused ? "Pausado" : STATUS_LABEL[tutor.status]}
                    </motion.p>
                  </AnimatePresence>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <HeaderButton label="Escolher voz" onClick={() => setVoiceMenu((v) => !v)} active={voiceMenu}>
                  <VoiceIcon className="h-4 w-4" />
                </HeaderButton>
                <HeaderButton label={voiceOn ? "Desligar voz" : "Ligar voz"} onClick={toggleVoice} active={!voiceOn}>
                  {voiceOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                </HeaderButton>
                {!compact && (
                  <HeaderButton label={wide ? "Tamanho padrão" : "Ampliar"} onClick={toggleWide}>
                    {wide ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                  </HeaderButton>
                )}
                <HeaderButton label={minimized ? "Expandir" : "Minimizar"} onClick={toggleMinimized}>
                  {minimized ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
                </HeaderButton>
                <HeaderButton label="Fechar" onClick={close}>
                  <X className="h-4 w-4" />
                </HeaderButton>
              </div>
            </motion.header>

            <AnimatePresence>
              {voiceMenu && !minimized && (
                <VoiceMenu
                  calm={calm}
                  voice={voicePrefs.voice}
                  style={voicePrefs.style}
                  previewing={tutor.previewing}
                  onPick={(voice) => updateVoicePrefs({ ...voicePrefs, voice })}
                  onStyle={(style) => updateVoicePrefs({ ...voicePrefs, style })}
                  onPreview={(voice) => (tutor.previewing === voice ? tutor.stopPreview() : void tutor.previewVoice(voice, voicePrefs.style))}
                  onClose={() => { tutor.stopPreview(); setVoiceMenu(false); }}
                />
              )}
            </AnimatePresence>

            {/* Corpo */}
            <motion.div
              animate={{ opacity: minimized ? 0 : 1 }}
              transition={{ duration: 0.18 }}
              className={cn("relative z-10 flex min-h-0 flex-1 flex-col", minimized && "pointer-events-none")}
              aria-hidden={minimized}
            >
              <AnimatePresence initial={false}>
                {section && (
                  <motion.div
                    key={section}
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    className="mx-4 mb-2 flex shrink-0 items-center gap-2 truncate rounded-full bg-[hsl(var(--background))] px-3 py-1.5 text-xs text-muted-foreground shadow-neu-pressed"
                  >
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[hsl(var(--accent))]" />
                    <span className="truncate">
                      Lendo agora: <span className="font-semibold text-foreground">{section}</span>
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Conversa (ocupa o espaço que sobra) */}
              <div ref={scrollRef} className="tutor-conversation-fade flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
                {isEmpty && <EmptyState calm={calm} onPick={(text) => void tutor.sendText(text)} />}

                {tutor.messages.map((message, index) => {
                  const isLast = index === tutor.messages.length - 1;
                  const waiting = message.role === "assistant" && isLast && !message.text && tutor.status === "thinking";
                  if (message.role === "assistant" && !message.text && !waiting && message.images.length === 0 && !message.imageState) return null;
                  return (
                    <motion.div
                      key={message.id}
                      initial={calm ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={calm ? calmTween : softSpring}
                      className={cn("flex flex-col gap-2", message.role === "user" ? "items-end" : "items-start")}
                    >
                      {(message.text || waiting) && (
                        <div
                          className={cn(
                            "max-w-[88%] whitespace-pre-line px-4 py-2.5 text-[15px] leading-relaxed",
                            message.role === "user"
                              ? "rounded-[20px] rounded-br-md bg-[image:var(--gradient-deep)] text-white shadow-md"
                              : "rounded-[20px] rounded-bl-md bg-card text-card-foreground shadow-neu-out-sm",
                          )}
                        >
                          {waiting ? (
                            <ThinkingDots />
                          ) : (
                            <StreamText chunks={message.chunks ?? [message.text]} showCaret={Boolean(message.streaming)} />
                          )}
                        </div>
                      )}
                      {message.imageState === "loading" && <ImageSkeleton calm={calm} />}
                      {message.imageState === "none" && (
                        <motion.span
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          className="flex items-center gap-1.5 rounded-full bg-[hsl(var(--muted)/0.6)] px-3 py-1.5 text-[11px] text-muted-foreground"
                        >
                          <ImageOff className="h-3.5 w-3.5" /> Não encontrei uma boa imagem para isso
                        </motion.span>
                      )}
                      {message.images.length > 0 && (
                        <ImageGallery images={message.images} calm={calm} onOpen={setZoomUrl} />
                      )}
                    </motion.div>
                  );
                })}
              </div>

              <AnimatePresence>
                {tutor.error && (
                  <motion.p
                    role="alert"
                    initial={{ opacity: 0, x: 0 }}
                    animate={calm ? { opacity: 1 } : { opacity: 1, x: [0, -6, 6, -4, 4, 0] }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.32 }}
                    className="mx-4 mb-2 shrink-0 rounded-2xl bg-[hsl(var(--destructive)/0.1)] px-3 py-2 text-xs font-medium text-[hsl(var(--destructive))]"
                  >
                    {tutor.error}
                  </motion.p>
                )}
              </AnimatePresence>

              {/* Campo de texto */}
              <div className="shrink-0 px-4 pt-1">
                <div className="flex items-center gap-2 rounded-full bg-[hsl(var(--background))] py-1 pl-4 pr-1 shadow-neu-pressed focus-within:ring-2 focus-within:ring-[hsl(var(--ring))]">
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") submitDraft(); }}
                    placeholder="Ou digite sua pergunta…"
                    maxLength={600}
                    className="h-9 min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                    aria-label="Digitar pergunta"
                  />
                  <AnimatePresence>
                    {draft.trim() && (
                      <motion.div
                        initial={{ scale: 0.6, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0.6, opacity: 0 }}
                        transition={calm ? calmTween : softSpring}
                      >
                        <RippleButton
                          label="Enviar"
                          onClick={submitDraft}
                          className="h-8 w-8 rounded-full bg-[image:var(--gradient-deep)] text-white shadow-md"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </RippleButton>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* Dock: três colunas fixas, nada se sobrepõe ao microfone */}
              <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 pb-5 pt-3">
                <div className="flex justify-start">
                  <AnimatePresence mode="wait" initial={false}>
                    {listening ? (
                      <DockChip key="cancel" calm={calm} label="Cancelar" onClick={() => tutor.stopListening(true)} icon={<X className="h-3.5 w-3.5" />} />
                    ) : !isEmpty && !busy ? (
                      <DockChip key="clear" calm={calm} label="Limpar" onClick={() => tutor.reset()} icon={<Trash2 className="h-3.5 w-3.5" />} />
                    ) : null}
                  </AnimatePresence>
                </div>

                <div className="flex flex-col items-center gap-1.5">
                  <MicOrb status={tutor.status} analyserRef={tutor.analyserRef} onClick={handleMic} calm={calm} />
                </div>

                <div className="flex justify-end">
                  <div className="flex items-center gap-2">
                    <AnimatePresence initial={false}>
                      {tutor.status === "speaking" && (
                        <DockIcon
                          key={tutor.paused ? "play" : "pause"}
                          calm={calm}
                          label={tutor.paused ? "Continuar" : "Pausar"}
                          onClick={tutor.paused ? tutor.resumeSpeech : tutor.pauseSpeech}
                          highlight={tutor.paused}
                        >
                          {tutor.paused ? <Play className="h-4 w-4 translate-x-[1px] fill-current" /> : <Pause className="h-4 w-4 fill-current" />}
                        </DockIcon>
                      )}
                      {busy && (
                        <DockIcon key="stop" calm={calm} label="Parar" onClick={() => tutor.stopAll()}>
                          <Square className="h-3.5 w-3.5 fill-current" />
                        </DockIcon>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              </div>
            </motion.div>

            {/* Alças de redimensionar */}
            {!compact && !minimized && (
              <>
                <div onPointerDown={startResize("ew")} className="absolute bottom-6 left-0 top-6 z-20 w-2 cursor-ew-resize" aria-hidden />
                <div onPointerDown={startResize("ns")} className="absolute bottom-0 left-6 right-6 z-20 h-2 cursor-ns-resize" aria-hidden />
                <div
                  onPointerDown={startResize("nesw")}
                  className="group absolute bottom-0 left-0 z-30 flex h-6 w-6 cursor-nesw-resize items-end justify-start p-1.5"
                  title="Arraste para redimensionar"
                >
                  <svg viewBox="0 0 10 10" className="h-2.5 w-2.5 text-muted-foreground/60 transition-colors group-hover:text-[hsl(var(--accent))]" aria-hidden>
                    <path d="M1 1v8h8M1 5v4h4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                  </svg>
                </div>
              </>
            )}
          </motion.section>
        )}
      </AnimatePresence>

      {/* Imagem ampliada (morph a partir da miniatura) */}
      <AnimatePresence>
        {zoomUrl && (
          <motion.div
            key="tutor-zoom"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setZoomUrl(null)}
            className="fixed inset-0 z-[190] flex items-center justify-center bg-[hsl(211_100%_11%/0.7)] p-6 backdrop-blur-md"
          >
            <motion.img
              layoutId={`tutor-img-${zoomUrl}`}
              src={zoomUrl}
              alt=""
              style={{ borderRadius: 20 }}
              transition={calm ? calmTween : softSpring}
              className="max-h-full max-w-full bg-white object-contain p-3 shadow-2xl"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

/* ================= Peças ================= */

function StatusDot({ status }: { status: TutorStatus }) {
  const color =
    status === "listening" ? "bg-[hsl(var(--destructive))]"
      : status === "thinking" ? "bg-[hsl(var(--warning))]"
        : status === "speaking" ? "bg-[hsl(var(--success))]"
          : "bg-[hsl(var(--accent))]";
  return (
    <span className="absolute -bottom-0.5 -right-0.5 flex h-3 w-3 items-center justify-center rounded-full bg-[hsl(var(--background))]">
      <span className={cn("h-2 w-2 rounded-full transition-colors duration-300", color, status !== "idle" && "tutor-rec")} />
    </span>
  );
}

function RippleButton({
  label,
  onClick,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  const { onPointerDown, ripples } = useRipple();
  return (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      onPointerDown={onPointerDown}
      whileTap={{ scale: 0.92 }}
      className={cn(
        "relative flex items-center justify-center overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]",
        className,
      )}
    >
      {ripples}
      {children}
    </motion.button>
  );
}

function HeaderButton({
  label,
  onClick,
  active,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <RippleButton
      label={label}
      onClick={onClick}
      className={cn(
        "h-9 w-9 rounded-full text-muted-foreground transition-[box-shadow,color] duration-200",
        "hover:text-foreground hover:shadow-neu-out-sm active:shadow-neu-pressed",
        active && "text-[hsl(var(--destructive))] shadow-neu-pressed",
      )}
    >
      {children}
    </RippleButton>
  );
}

function DockChip({
  label,
  icon,
  onClick,
  tone = "soft",
  calm,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  tone?: "soft" | "strong";
  calm: boolean;
}) {
  const { onPointerDown, ripples } = useRipple();
  return (
    <motion.button
      type="button"
      onClick={onClick}
      onPointerDown={onPointerDown}
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.8 }}
      transition={calm ? calmTween : softSpring}
      whileTap={{ scale: 0.94 }}
      className={cn(
        "relative flex h-10 min-w-[44px] items-center gap-1.5 overflow-hidden rounded-full px-3.5 text-xs font-semibold",
        "transition-shadow duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]",
        tone === "strong"
          ? "bg-[hsl(var(--foreground))] text-[hsl(var(--background))] shadow-md"
          : "bg-[hsl(var(--background))] text-muted-foreground shadow-neu-out-sm hover:text-foreground active:shadow-neu-pressed",
      )}
    >
      {ripples}
      {icon}
      {label}
    </motion.button>
  );
}

/**
 * Microfone principal. Cada estado tem um visual próprio:
 * parado (respira), ouvindo (anéis + barras no volume da voz),
 * pensando (anel girando + pontos), falando (barras no volume da voz do tutor).
 */
function MicOrb({
  status,
  analyserRef,
  onClick,
  calm,
}: {
  status: TutorStatus;
  analyserRef: MutableRefObject<AnalyserNode | null>;
  onClick: () => void;
  calm: boolean;
}) {
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const haloRef = useRef<HTMLSpanElement>(null);
  const { onPointerDown, ripples } = useRipple();
  const reactive = status === "listening" || status === "speaking";

  // Loop de volume: escreve direto no estilo, sem re-render
  useEffect(() => {
    if (!reactive) return;
    const freq = new Uint8Array(64);
    const start = performance.now();
    let raf = 0;
    const loop = (now: number) => {
      const analyser = analyserRef.current;
      const levels: number[] = [];
      if (analyser) {
        analyser.getByteFrequencyData(freq);
        for (let i = 0; i < 5; i++) levels.push(freq[2 + i * 5] / 255);
      } else {
        // Sem analisador (ex.: áudio em blob): onda procedural para nunca ficar parado
        const t = (now - start) / 1000;
        for (let i = 0; i < 5; i++) {
          levels.push(0.35 + 0.32 * Math.sin(t * (7 + i * 1.3) + i * 1.7) * Math.sin(t * 2.3 + i));
        }
      }
      let sum = 0;
      levels.forEach((v, i) => {
        sum += v;
        const bar = barRefs.current[i];
        if (bar) bar.style.transform = `scaleY(${(0.22 + Math.max(0, v) * 1.2).toFixed(3)})`;
      });
      const avg = sum / levels.length;
      if (haloRef.current) {
        haloRef.current.style.transform = `scale(${(1 + avg * 0.5).toFixed(3)})`;
        haloRef.current.style.opacity = (0.25 + avg * 0.55).toFixed(3);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [reactive, analyserRef]);

  const label = status === "listening" ? "Enviar fala" : status === "speaking" ? "Interromper e falar" : "Falar";

  return (
    <div className="relative flex h-[76px] w-[76px] items-center justify-center">
      {/* Camadas de fundo por estado */}
      {status === "idle" && <span aria-hidden className="tutor-breathe absolute inset-[6px] rounded-full bg-[hsl(var(--accent)/0.35)]" />}
      {status === "listening" && (
        <>
          <span aria-hidden className="tutor-ring absolute inset-[6px] bg-[hsl(var(--accent)/0.55)]" />
          <span aria-hidden className="tutor-ring is-delayed absolute inset-[6px] bg-[hsl(var(--accent)/0.55)]" />
        </>
      )}
      {reactive && (
        <span
          ref={haloRef}
          aria-hidden
          className={cn(
            "absolute inset-[6px] rounded-full transition-colors duration-300",
            status === "speaking" ? "bg-[hsl(var(--success)/0.45)]" : "bg-[hsl(var(--accent)/0.4)]",
          )}
        />
      )}
      {status === "thinking" && (
        <span
          aria-hidden
          className="tutor-spin absolute inset-0 rounded-full"
          style={{
            background: "conic-gradient(from 0deg, transparent 0deg, hsl(var(--accent)) 90deg, transparent 180deg)",
            WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))",
            mask: "radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))",
          }}
        />
      )}

      <motion.button
        type="button"
        onClick={onClick}
        onPointerDown={onPointerDown}
        aria-label={label}
        whileHover={calm ? undefined : { scale: 1.05 }}
        whileTap={{ scale: 0.92 }}
        transition={softSpring}
        className="relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-full text-white shadow-[0_10px_24px_-8px_hsl(210_83%_25%/0.6)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] focus-visible:ring-offset-2"
      >
        {/* Fundo: navy (padrão) com troca suave para azul neon ao ouvir */}
        <span aria-hidden className="absolute inset-0 bg-[image:var(--gradient-deep)]" />
        <span
          aria-hidden
          className={cn(
            "absolute inset-0 bg-[image:var(--gradient-neon)] transition-opacity duration-300",
            status === "listening" ? "opacity-100" : "opacity-0",
          )}
        />
        {/* Brilho superior (vidro) */}
        <span aria-hidden className="absolute inset-0 rounded-full bg-[radial-gradient(circle_at_32%_24%,rgba(255,255,255,0.22),transparent_52%)]" />
        <span aria-hidden className="absolute inset-0 rounded-full ring-1 ring-inset ring-white/15" />
        {ripples}

        <AnimatePresence mode="wait" initial={false}>
          {status === "idle" && (
            <motion.span key="mic" {...iconSwap(calm)} className="relative">
              <Mic className="h-6 w-6" />
            </motion.span>
          )}
          {reactive && (
            <motion.span key="bars" {...iconSwap(calm)} className="relative flex h-6 items-center gap-[3px]" aria-hidden>
              {[0, 1, 2, 3, 4].map((i) => (
                <span
                  key={i}
                  ref={(el) => { barRefs.current[i] = el; }}
                  className="h-full w-[3px] rounded-full bg-white will-change-transform"
                  style={{ transform: "scaleY(0.3)" }}
                />
              ))}
            </motion.span>
          )}
          {status === "thinking" && (
            <motion.span key="dots" {...iconSwap(calm)} className="relative flex items-center gap-1" aria-hidden>
              {[0, 1, 2].map((i) => <span key={i} className="tutor-dot h-1.5 w-1.5 rounded-full bg-white" />)}
            </motion.span>
          )}
        </AnimatePresence>

        {status === "listening" && (
          <span aria-hidden className="tutor-rec absolute right-3 top-3 h-2 w-2 rounded-full bg-[hsl(var(--destructive))] ring-2 ring-white/80" />
        )}
      </motion.button>
    </div>
  );
}

const iconSwap = (calm: boolean) => ({
  initial: calm ? { opacity: 0 } : { opacity: 0, scale: 0.5, rotate: -20 },
  animate: { opacity: 1, scale: 1, rotate: 0 },
  exit: calm ? { opacity: 0 } : { opacity: 0, scale: 0.5, rotate: 20 },
  transition: calm ? { duration: 0.15 } : { type: "spring" as const, stiffness: 500, damping: 30 },
});

function EmptyState({ calm, onPick }: { calm: boolean; onPick: (text: string) => void }) {
  return (
    <motion.div
      initial="hidden"
      animate="show"
      variants={{ show: { transition: { staggerChildren: calm ? 0 : 0.06, delayChildren: calm ? 0 : 0.12 } } }}
      className="flex flex-1 flex-col items-center justify-center gap-4 py-4 text-center"
    >
      <motion.span
        variants={fadeUp(calm)}
        className="flex h-14 w-14 items-center justify-center rounded-[20px] bg-[hsl(var(--background))] text-[hsl(var(--primary-glow))] shadow-neu-out-sm"
      >
        <TutorGlyph active className="h-7 w-7" />
      </motion.span>
      <motion.div variants={fadeUp(calm)} className="space-y-1">
        <p className="font-display text-base font-semibold tracking-tight">Pergunte sobre o que está lendo</p>
        <p className="mx-auto max-w-[260px] text-sm leading-relaxed text-muted-foreground">
          Explico de forma simples, resumo ou mostro o que mais importa.
        </p>
      </motion.div>
      <div className="flex flex-wrap justify-center gap-2">
        {QUICK_PROMPTS.map((prompt) => (
          <QuickChip key={prompt.label} calm={calm} label={prompt.label} onClick={() => onPick(prompt.text)} />
        ))}
      </div>
    </motion.div>
  );
}

function QuickChip({ label, onClick, calm }: { label: string; onClick: () => void; calm: boolean }) {
  const { onPointerDown, ripples } = useRipple();
  return (
    <motion.button
      type="button"
      variants={fadeUp(calm)}
      onClick={onClick}
      onPointerDown={onPointerDown}
      whileHover={calm ? undefined : { y: -2 }}
      whileTap={{ scale: 0.95 }}
      className="relative overflow-hidden rounded-full bg-[hsl(var(--background))] px-3.5 py-2 text-xs font-semibold text-[hsl(var(--primary-glow))] shadow-neu-out-sm transition-shadow hover:shadow-neon-blue active:shadow-neu-pressed focus:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
    >
      {ripples}
      {label}
    </motion.button>
  );
}

const fadeUp = (calm: boolean) => ({
  hidden: calm ? { opacity: 0 } : { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: calm ? calmTween : softSpring },
});

function ThinkingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-1.5" aria-label="Pensando">
      {[0, 1, 2].map((i) => <span key={i} className="tutor-dot h-1.5 w-1.5 rounded-full bg-[hsl(var(--primary-glow))]" />)}
    </span>
  );
}

function StreamText({ chunks, showCaret }: { chunks: string[]; showCaret: boolean }) {
  return (
    <>
      {chunks.map((chunk, index) => <span key={index} className="tutor-chunk">{chunk}</span>)}
      {showCaret && <span className="tutor-caret" aria-hidden />}
    </>
  );
}

/* ---------- Peças novas: voz, pausa, imagem ---------- */

function VoiceIcon({ className }: { className?: string }) {
  // Cabeça falando com ondas: "escolher voz"
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden className={className}>
      <path d="M4 20c0-3 2.2-5 5-5s5 2 5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="9" cy="8.5" r="3.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M16.5 6.5c1 .9 1.5 2 1.5 3.2s-.5 2.3-1.5 3.2M19 4.5c1.6 1.4 2.4 3.2 2.4 5.2s-.8 3.8-2.4 5.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function DockIcon({
  label,
  onClick,
  highlight,
  calm,
  children,
}: {
  label: string;
  onClick: () => void;
  highlight?: boolean;
  calm: boolean;
  children: ReactNode;
}) {
  const { onPointerDown, ripples } = useRipple();
  return (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      onPointerDown={onPointerDown}
      initial={{ opacity: 0, scale: 0.6 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.6 }}
      transition={calm ? calmTween : softSpring}
      whileTap={{ scale: 0.9 }}
      className={cn(
        "relative flex h-11 w-11 items-center justify-center overflow-hidden rounded-full transition-shadow duration-200",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]",
        highlight
          ? "bg-[image:var(--gradient-deep)] text-white shadow-[0_8px_20px_-8px_hsl(210_83%_25%/0.7)]"
          : "bg-[hsl(var(--background))] text-foreground shadow-neu-out-sm hover:text-[hsl(var(--primary-glow))] active:shadow-neu-pressed",
      )}
    >
      {ripples}
      <span className="relative">{children}</span>
    </motion.button>
  );
}

function ImageSkeleton({ calm }: { calm: boolean }) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={calm ? calmTween : softSpring}
      className="relative h-40 w-[min(88%,260px)] overflow-hidden rounded-[18px] bg-[hsl(var(--muted)/0.7)]"
      aria-label="Buscando imagem"
    >
      <span aria-hidden className="tutor-shimmer absolute inset-y-0 -left-1/2 w-1/2 bg-gradient-to-r from-transparent via-white/60 to-transparent" />
      <span className="absolute bottom-2 left-3 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        <span className="tutor-dot h-1.5 w-1.5 rounded-full bg-[hsl(var(--primary-glow))]" />
        Buscando imagem…
      </span>
    </motion.div>
  );
}

function VoiceMenu({
  voice,
  style,
  previewing,
  onPick,
  onStyle,
  onPreview,
  onClose,
  calm,
}: {
  voice: string;
  style: VoiceStyle;
  previewing: string | null;
  onPick: (voice: string) => void;
  onStyle: (style: VoiceStyle) => void;
  onPreview: (voice: string) => void;
  onClose: () => void;
  calm: boolean;
}) {
  return (
    <motion.div
      initial={calm ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={calm ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
      transition={calm ? calmTween : softSpring}
      style={{ transformOrigin: "100% 0%" }}
      className="absolute inset-x-3 bottom-3 top-[68px] z-40 flex flex-col overflow-hidden rounded-[22px] border border-[hsl(var(--border)/0.8)] bg-[hsl(var(--background))] shadow-[0_18px_40px_-16px_hsl(211_100%_11%/0.35)]"
      role="dialog"
      aria-label="Escolher voz"
    >
      <div className="flex items-center justify-between px-4 pb-2 pt-3">
        <p className="font-display text-sm font-semibold tracking-tight">Voz do tutor</p>
        <HeaderButton label="Fechar" onClick={onClose}>
          <X className="h-4 w-4" />
        </HeaderButton>
      </div>

      {/* Estilo */}
      <div className="px-4">
        <div className="relative grid grid-cols-2 rounded-full bg-[hsl(var(--background))] p-1 shadow-neu-pressed">
          <motion.span
            aria-hidden
            className="absolute bottom-1 top-1 w-[calc(50%-4px)] rounded-full bg-[image:var(--gradient-deep)] shadow-md"
            animate={{ x: style === "rapida" ? 0 : "100%" }}
            transition={calm ? calmTween : softSpring}
            style={{ left: 4 }}
          />
          {(["rapida", "expressiva"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => onStyle(option)}
              className={cn(
                "relative z-10 h-8 rounded-full text-xs font-semibold transition-colors",
                style === option ? "text-white" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option === "rapida" ? "Rápida" : "Expressiva"}
            </button>
          ))}
        </div>
        <p className="px-1 pt-2 text-[11px] leading-snug text-muted-foreground">
          {style === "rapida"
            ? "Responde mais rápido. Bom para tirar dúvidas em sequência."
            : "Entonação mais viva, com mais variação. Pode demorar um pouco mais para começar a falar."}
        </p>
      </div>

      {/* Lista de vozes */}
      <div className="mt-2 grid min-h-0 flex-1 grid-cols-2 content-start gap-2 overflow-y-auto px-4 pb-4 pt-1 sm:grid-cols-3">
        {VOICE_OPTIONS.map((option) => {
          const selected = option.id === voice;
          const playing = previewing === option.id;
          return (
            <div
              key={option.id}
              className={cn(
                "group relative flex items-center gap-2 rounded-2xl px-2.5 py-2 transition-shadow",
                selected ? "bg-card shadow-[0_0_0_2px_hsl(var(--accent))]" : "bg-card/60 hover:shadow-neu-out-sm",
              )}
            >
              <button
                type="button"
                onClick={() => onPick(option.id)}
                className="flex min-w-0 flex-1 flex-col items-start text-left focus:outline-none"
                aria-pressed={selected}
              >
                <span className="flex items-center gap-1 text-[13px] font-semibold text-foreground">
                  {option.label}
                  {selected && <Check className="h-3.5 w-3.5 text-[hsl(var(--success))]" />}
                </span>
                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{option.kind}</span>
              </button>
              <button
                type="button"
                onClick={() => onPreview(option.id)}
                aria-label={playing ? `Parar amostra de ${option.label}` : `Ouvir ${option.label}`}
                className={cn(
                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors",
                  playing ? "bg-[image:var(--gradient-deep)] text-white" : "bg-[hsl(var(--muted))] text-foreground hover:text-[hsl(var(--primary-glow))]",
                )}
              >
                {playing ? <TutorGlyph active className="h-4 w-4" /> : <Play className="h-3 w-3 translate-x-[1px] fill-current" />}
              </button>
            </div>
          );
        })}
      </div>
    </motion.div>
  );
}

/** Até 3 imagens: a primeira em destaque, as outras em miniatura. Clique amplia. */
function ImageGallery({ images, calm, onOpen }: { images: MedicalImage[]; calm: boolean; onOpen: (url: string) => void }) {
  const [main, ...rest] = images;
  return (
    <motion.div
      initial="hidden"
      animate="show"
      variants={{ show: { transition: { staggerChildren: calm ? 0 : 0.07 } } }}
      className="flex w-full max-w-[92%] flex-col gap-2"
    >
      <GalleryTile image={main} calm={calm} onOpen={onOpen} large />
      {rest.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {rest.map((img) => <GalleryTile key={img.full} image={img} calm={calm} onOpen={onOpen} />)}
        </div>
      )}
    </motion.div>
  );
}

function GalleryTile({ image, calm, onOpen, large }: { image: MedicalImage; calm: boolean; onOpen: (url: string) => void; large?: boolean }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <motion.button
      type="button"
      layoutId={`tutor-img-${image.full}`}
      variants={{ hidden: { opacity: 0, scale: 0.96 }, show: { opacity: 1, scale: 1, transition: calm ? calmTween : softSpring } }}
      onClick={() => onOpen(image.full)}
      whileHover={calm ? undefined : { y: -2 }}
      style={{ borderRadius: 18 }}
      className="group relative overflow-hidden bg-white text-left shadow-neu-out-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
      aria-label={`Ampliar imagem: ${image.title}`}
    >
      {!loaded && <span aria-hidden className="absolute inset-0 bg-[hsl(var(--muted)/0.7)]"><span className="tutor-shimmer absolute inset-y-0 -left-1/2 w-1/2 bg-gradient-to-r from-transparent via-white/60 to-transparent" /></span>}
      <img
        src={image.thumb}
        alt={image.title}
        loading="lazy"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className={cn("w-full bg-white object-contain p-2 transition-opacity duration-300", large ? "h-48" : "h-24", loaded ? "opacity-100" : "opacity-0")}
      />
      <span className="flex items-center justify-between gap-2 px-3 pb-2 text-[11px] text-muted-foreground">
        <span className="min-w-0 truncate">{large ? image.title : image.source}</span>
        {large && <span className="shrink-0 text-[10px] uppercase tracking-wide opacity-70">{image.source}</span>}
      </span>
    </motion.button>
  );
}
