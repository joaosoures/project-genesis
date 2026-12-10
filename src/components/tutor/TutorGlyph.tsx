import { cn } from "@/lib/utils";
import "./tutor.css";

/**
 * Ícone próprio do tutor: um balão de fala com barras de áudio.
 * Com `active`, as barras se movem como um equalizador.
 */
export function TutorGlyph({ active = false, className }: { active?: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={cn("tutor-glyph", active && "is-active", className)}
    >
      <path
        d="M7.5 3h9A3.5 3.5 0 0 1 20 6.5v6a3.5 3.5 0 0 1-3.5 3.5H12l-4.1 3.3a.8.8 0 0 1-1.3-.62V16A3.5 3.5 0 0 1 4 12.5v-6A3.5 3.5 0 0 1 7.5 3Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <rect className="tutor-glyph-bar" x="8.2" y="7.4" width="1.6" height="4.8" rx="0.8" fill="currentColor" />
      <rect className="tutor-glyph-bar" x="11.2" y="6.2" width="1.6" height="7.2" rx="0.8" fill="currentColor" />
      <rect className="tutor-glyph-bar" x="14.2" y="8" width="1.6" height="3.6" rx="0.8" fill="currentColor" />
    </svg>
  );
}
