"use client";

import { useEffect, useRef } from "react";

/**
 * A number on split-flap tiles, like a departure board. When the value differs from the last one this
 * tab saw for the same id, the changed digits flip once. Screen readers get the plain number.
 */
export function Flap({ value, id, digits = 2 }: { value: number; id: string; digits?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const text = String(value).padStart(digits, "0");

  useEffect(() => {
    const key = `echo-flap:${id}`;
    let prev: string | null = null;
    try {
      prev = sessionStorage.getItem(key);
      sessionStorage.setItem(key, text);
    } catch {
      return;
    }
    if (prev === null || prev === text || !ref.current) return;
    const old = prev.padStart(text.length, " ");
    const tiles = ref.current.querySelectorAll<HTMLElement>(".flap-d");
    tiles.forEach((tile, i) => {
      if (old[old.length - text.length + i] === text[i]) return;
      tile.classList.remove("flip");
      void tile.offsetWidth; // restart the animation
      tile.classList.add("flip");
    });
  }, [id, text]);

  return (
    <span className="flap" ref={ref}>
      <span className="sr-only">{value}</span>
      {[...text].map((d, i) => (
        <span key={i} className="flap-d" aria-hidden="true">
          {d}
        </span>
      ))}
    </span>
  );
}
