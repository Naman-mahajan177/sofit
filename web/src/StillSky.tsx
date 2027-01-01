import { css, isNight, skyAt } from './atmosphere';
import one from './sky/clouds-1.webp';
import two from './sky/clouds-2.webp';
import three from './sky/clouds-3.webp';

const CLOUDS = [one, two, three];

/** A few dozen stars, the same ones every night. */
const STARS = (() => {
  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const dots = Array.from({ length: 70 }, () => `<circle cx="${(next() * 400).toFixed(0)}" cy="${(next() ** 1.4 * 420).toFixed(0)}" r="${(0.4 + next() * 0.6).toFixed(2)}" opacity="${(0.25 + next() * 0.65).toFixed(2)}"/>`).join('');
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 860" fill="#fff">${dots}</svg>`)}")`;
})();

const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);

/**
 * The sky for touch screens: the same clouds, drawn ahead of time. Phones differ in how exactly their graphics chips
 * count, which tore the live version into shards, and drawing it thirty times a second took frames away from scrolling.
 * Here the phone only slides a finished picture, which costs it nothing.
 */
export function StillSky({ hour }: { hour: number }) {
  const s = skyAt(hour);
  const night = isNight(hour);
  const along = night ? ((hour + 24 - 17.95) % 24) / 12.15 : (hour - 6.1) / 11.85;
  const sun = `${(8 + along * 84).toFixed(1)}% ${(66 - Math.sin(along * Math.PI) * 56).toFixed(1)}%`;
  const [glow, strength] = night ? ['140 168 242', 0.2] : ['255 247 230', 0.62];
  const fade = [0, 12, 26, 44, 68, 100].map((r) => `rgb(${glow} / ${(strength * Math.exp(-(r / 100) * 2.6) * (1 - r / 100)).toFixed(3)}) ${r}vh`).join(', ');
  const lit = night ? mix(s.middle, s.horizon, 0.75).map((v, i) => Math.min(1, v + [0.06, 0.08, 0.13][i])) : mix([1, 1, 1], s.horizon, 0.18);
  const clouds = `url("${CLOUDS[new Date().getDate() % CLOUDS.length]}")`;
  return (
    <div className="sky" aria-hidden="true" style={{ background: `radial-gradient(circle at ${sun}, ${fade}), linear-gradient(${css(s.top)}, ${css(s.middle)} 50%, ${css(s.horizon)} 88%)` }}>
      {night && <i className="stars" style={{ backgroundImage: STARS }} />}
      <i className="clouds" style={{ backgroundColor: css(lit), opacity: night ? 0.62 : 0.9, maskImage: clouds, WebkitMaskImage: clouds }} />
    </div>
  );
}
