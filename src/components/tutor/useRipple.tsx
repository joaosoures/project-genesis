import { useCallback, useState, type PointerEvent as ReactPointerEvent } from "react";
import "./tutor.css";

interface RippleItem {
  id: number;
  x: number;
  y: number;
  size: number;
}

let rippleId = 0;

/**
 * Ripple no ponto do toque. O botão precisa de `relative overflow-hidden`.
 * Uso: const { onPointerDown, ripples } = useRipple(); <button onPointerDown={onPointerDown}>{ripples}...</button>
 */
export function useRipple() {
  const [items, setItems] = useState<RippleItem[]>([]);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2.2;
    const item = {
      id: ++rippleId,
      x: event.clientX - rect.left - size / 2,
      y: event.clientY - rect.top - size / 2,
      size,
    };
    setItems((list) => [...list.slice(-3), item]);
  }, []);

  const ripples = items.map((item) => (
    <span
      key={item.id}
      className="tutor-ripple"
      style={{ left: item.x, top: item.y, width: item.size, height: item.size }}
      onAnimationEnd={() => setItems((list) => list.filter((r) => r.id !== item.id))}
    />
  ));

  return { onPointerDown, ripples };
}
