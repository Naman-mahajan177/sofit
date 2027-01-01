import { useEffect, useState } from 'react';

/** The three arcs of the Cirrus mark: [radius, upper tip, lower tip] in degrees on a 1024 grid. */
const ARCS = [
  [399.5, -44.6, 38.9],
  [312, -65.4, 28.6],
  [224.5, -44.1, 43.9],
] as const;
const point = (r: number, deg: number) => `${512 + r * Math.cos((deg * Math.PI) / 180)} ${512 + r * Math.sin((deg * Math.PI) / 180)}`;

/** The logo. Given scores from 0 to 1 it becomes the gauge: each arc fills from its lower tip, round the back, to the top. */
export function Mark({ values, className }: { values?: (number | null)[]; className?: string }) {
  const [drawn, setDrawn] = useState(!values);
  useEffect(() => {
    const id = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <svg viewBox="80 80 864 864" className={`mark ${className ?? ''}`} aria-hidden="true">
      {ARCS.map(([r, up, low], i) => {
        const d = `M${point(r, low)} A${r} ${r} 0 1 1 ${point(r, up)}`;
        const value = values ? values[i] : 1;
        return (
          <g key={r} className={`arc arc-${i}`}>
            {values && <path d={d} className="arc-track" />}
            <path d={d} pathLength={1} className="arc-fill" style={{ strokeDashoffset: drawn ? 1 - Math.min(1, value ?? 0) : 1, opacity: value ? 1 : 0 }} />
          </g>
        );
      })}
    </svg>
  );
}
