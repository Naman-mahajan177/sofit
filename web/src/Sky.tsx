import { useEffect, useRef } from 'react';

import { css, skyAt, startSky } from './atmosphere';
import { PHONE } from './platform';
import { StillSky } from './StillSky';

const TOUCH = PHONE || matchMedia('(pointer: coarse)').matches;

export const Sky = ({ hour }: { hour: number }) => (TOUCH ? <StillSky hour={hour} /> : <LiveSky hour={hour} />);

function LiveSky({ hour }: { hour: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const now = useRef(hour);
  useEffect(() => {
    now.current = hour;
  }, [hour]);
  useEffect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    return startSky(ref.current!, () => ({ hour: now.current, density: 0.5, still })) ?? undefined;
  }, []);
  const s = skyAt(hour);
  return <canvas ref={ref} className="sky" aria-hidden="true" style={{ background: `linear-gradient(${css(s.top)}, ${css(s.middle)} 50%, ${css(s.horizon)})` }} />;
}
