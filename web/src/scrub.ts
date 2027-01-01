import { type PointerEvent, useEffect, useRef } from 'react';

/**
 * Reading a chart with a finger. Scrolling past must not touch it, so it answers to a tap or a sideways drag only, and
 * the reading stays until the page moves or something else is tapped. A mouse reads by moving, as before.
 */
export function useScrub(read: (clientX: number, box: DOMRect) => void, clear: () => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const sideways = useRef(false);
  const off = useRef<(() => void) | null>(null);
  useEffect(() => () => off.current?.(), []);
  const hold = (el: Element) => {
    off.current?.();
    const end = (e: Event) => {
      if (e.type === 'pointerdown' && el.contains(e.target as Node)) return;
      off.current?.();
      clear();
    };
    addEventListener('scroll', end, { passive: true, capture: true });
    addEventListener('pointerdown', end, true);
    off.current = () => {
      removeEventListener('scroll', end, true);
      removeEventListener('pointerdown', end, true);
      off.current = null;
    };
  };
  const box = (e: PointerEvent) => e.currentTarget.getBoundingClientRect();
  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return read(e.clientX, box(e));
      start.current = { x: e.clientX, y: e.clientY };
      sideways.current = false;
    },
    onPointerMove: (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return read(e.clientX, box(e));
      if (!start.current) return;
      if (!sideways.current && Math.abs(e.clientX - start.current.x) > 8) {
        sideways.current = true;
        hold(e.currentTarget);
      }
      if (sideways.current) read(e.clientX, box(e));
    },
    onPointerUp: (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || !start.current) return;
      const tapped = !sideways.current && Math.abs(e.clientY - start.current.y) < 8;
      start.current = null;
      if (!tapped) return;
      hold(e.currentTarget);
      read(e.clientX, box(e));
    },
    onPointerCancel: () => {
      start.current = null;
      if (!sideways.current) return;
      off.current?.();
      clear();
    },
    onPointerLeave: (e: PointerEvent) => e.pointerType === 'mouse' && clear(),
  };
}
