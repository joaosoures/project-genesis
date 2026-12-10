import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { TutorGlyph } from "./TutorGlyph";
import { useRipple } from "./useRipple";
import type { TutorStatus } from "@/lib/tutor/useTutorSession";

const SEEN_KEY = "tutor-voz-seen";

interface TutorTriggerProps {
  open: boolean;
  status: TutorStatus;
  onToggle: () => void;
}

/**
 * Botão do tutor na pilha flutuante da página (junto de Notas).
 * Mesmo formato do botão de Notas, para os dois parecerem uma família.
 */
export default function TutorTrigger({ open, status, onToggle }: TutorTriggerProps) {
  const { onPointerDown, ripples } = useRipple();
  const [attention, setAttention] = useState(false);

  // Chama atenção só na primeira vez que o aluno vê o botão
  useEffect(() => {
    try {
      if (!localStorage.getItem(SEEN_KEY)) {
        setAttention(true);
        localStorage.setItem(SEEN_KEY, "1");
      }
    } catch {
      /* storage indisponível: ignora */
    }
  }, []);

  const busy = status !== "idle";

  return (
    <button
      type="button"
      onClick={onToggle}
      onPointerDown={onPointerDown}
      aria-label={open ? "Fechar o tutor de voz" : "Abrir o tutor de voz"}
      aria-expanded={open}
      className={cn(
        "group relative flex h-12 items-center gap-2 overflow-hidden rounded-full bg-card pl-1.5 pr-4 text-card-foreground shadow-xl",
        "transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] sm:h-14 sm:pl-2 sm:pr-5",
        open && "ring-2 ring-[hsl(var(--accent))]",
      )}
    >
      {ripples}
      <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[image:var(--gradient-deep)] text-white shadow-neon-blue sm:h-10 sm:w-10">
        {attention && (
          <span
            aria-hidden
            className="tutor-attention absolute inset-0 rounded-full bg-[hsl(var(--accent))]"
            onAnimationEnd={() => setAttention(false)}
          />
        )}
        <TutorGlyph active={busy} className="relative h-5 w-5 transition-transform duration-300 group-hover:scale-110" />
        {status === "listening" && (
          <span aria-hidden className="tutor-rec absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-card bg-[hsl(var(--destructive))]" />
        )}
      </span>
      <span className="font-display text-sm font-semibold tracking-tight">Tutor</span>
    </button>
  );
}
