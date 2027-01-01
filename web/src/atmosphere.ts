/** Colours of the sky through the day, as [hour, top, middle, horizon]. */
const SKY: [number, string, string, string][] = [
  [0, '#050B1C', '#0B1936', '#1B3157'],
  [4.8, '#070F24', '#14244A', '#3B3F6B'],
  [5.9, '#34497F', '#8A82AB', '#E0A79A'],
  [6.6, '#7FA3D4', '#CFC9DF', '#FAD9C2'],
  [9, '#5B9BDA', '#9DCAEE', '#E2EFF7'],
  [15.5, '#5795D6', '#9CC8EC', '#E4EFF5'],
  [17.4, '#6F9CD2', '#C5C6DC', '#FBD3AC'],
  [18.1, '#3F5A94', '#9A86A9', '#F0A487'],
  [19, '#131F45', '#3A3E70', '#A8707F'],
  [20.3, '#060D21', '#0E1C3C', '#22375F'],
  [24, '#050B1C', '#0B1936', '#1B3157'],
];

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);

export const isNight = (hour: number) => hour < 6.1 || hour >= 17.95;

export function skyAt(hour: number): { top: number[]; middle: number[]; horizon: number[] } {
  const i = Math.max(1, SKY.findIndex(([h]) => h > hour));
  const [h0, ...a] = SKY[i - 1];
  const [h1, ...b] = SKY[i];
  const t = (hour - h0) / (h1 - h0);
  const [top, middle, horizon] = a.map((c, k) => mix(rgb(c), rgb(b[k]), t));
  return { top, middle, horizon };
}

export const css = (c: number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`;

const VERTEX = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';

/**
 * Cirrus: ice blown into long strands that hook at one end. Noise is stretched along the wind, then bent by
 * a second, slower noise, which is what curls the ends.
 */
const FRAGMENT = `
precision highp float;
uniform vec2 size; uniform float time; uniform vec3 top, middle, horizon; uniform vec2 sun; uniform float night, density;
float hash(vec2 p){ p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; mat2 m = mat2(.8,-.6,.6,.8);
  for(int i = 0; i < 5; i++){ v += a * noise(p); p = m * p * 2.03 + 17.; a *= .5; } return v; }
float strands(vec2 p){ float v = 0., a = .55; for(int i = 0; i < 4; i++){ v += a * noise(p); p = p * vec2(1.7, 2.3) + 9.; a *= .52; } return v; }
void main(){
  vec2 uv = gl_FragCoord.xy / size; float aspect = size.x / size.y;
  vec3 col = uv.y > .5 ? mix(middle, top, smoothstep(.5, 1.05, uv.y)) : mix(horizon, middle, smoothstep(.12, .5, uv.y));
  vec2 s = vec2(sun.x * aspect, sun.y); float d = distance(vec2(uv.x * aspect, uv.y), s);
  vec3 glow = mix(vec3(1., .97, .9), vec3(.55, .66, .95), night);
  col = mix(col, glow, exp(-d * mix(2.6, 2.2, night)) * mix(.62, .2, night));
  if(night > .5){ vec2 g = gl_FragCoord.xy / 2.6; vec2 cell = floor(g); float h = hash(cell);
    vec2 off = vec2(hash(cell + 7.), hash(cell + 13.)) * .5 + .25; float r = length(fract(g) - off);
    col += step(.99915, h) * smoothstep(.34, .05, r) * smoothstep(.3, .85, uv.y) * (.25 + .75 * hash(cell + 3.)); }
  float t = time * .006; vec2 p = vec2(uv.x * aspect, uv.y); float c = cos(-.2), n = sin(-.2); p = mat2(c, -n, n, c) * p;
  vec2 bend = vec2(fbm(p * 1.15 + vec2(t, 2.)), fbm(p * 1.15 + vec2(7., t * .7)));
  vec2 q = p + (bend - .5) * vec2(.62, .5);
  float body = smoothstep(.4 - density * .1, .72, fbm(q * vec2(.8, 1.9) + vec2(t * 1.6, 3.)));
  float fine = strands(q * vec2(2.1, 17.) + vec2(t * 3.2, bend.x * 3.));
  float wide = strands(q * vec2(1.1, 6.) + vec2(t * 2.1, bend.y * 2. + 5.));
  float cloud = body * (smoothstep(.34, .86, fine) * .75 + smoothstep(.36, .9, wide) * .7);
  cloud += .55 * smoothstep(.52, .84, fbm(q * vec2(1.7, 4.2) - vec2(t * 2., 4.))) * smoothstep(.38, .8, fine);
  cloud = 1. - exp(-cloud * 1.9); cloud *= smoothstep(.02, .36, uv.y) * mix(1., .8, smoothstep(.7, 1., uv.y));
  vec3 lit = mix(mix(vec3(1.), horizon, .18), mix(middle, horizon, .75) + vec3(.06, .08, .13), night);
  col = mix(col, lit, clamp(cloud, 0., 1.) * mix(.9, .62, night));
  col += (hash(gl_FragCoord.xy + fract(time)) - .5) / 180.;
  gl_FragColor = vec4(col, 1.);
}`;

export type SkyState = { hour: number; density: number; still: boolean };

/** Draws the sky into a canvas. Returns null when the browser has no WebGL; the CSS gradient stays visible then. */
export function startSky(canvas: HTMLCanvasElement, state: () => SkyState): (() => void) | null {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error(gl.getShaderInfoLog(shader));
      return null;
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.bindAttribLocation(program, 0, 'p');
  gl.vertexAttribPointer(gl.getAttribLocation(program, 'p'), 2, gl.FLOAT, false, 0, 0);
  const u = (name: string) => gl.getUniformLocation(program, name);
  const at = { size: u('size'), time: u('time'), top: u('top'), middle: u('middle'), horizon: u('horizon'), sun: u('sun'), night: u('night'), density: u('density') };

  let frame = 0;
  let last = 0;
  let visible = true;
  const draw = (now: number) => {
    const { hour, density } = state();
    // Clouds are soft, so fewer pixels than the screen has look the same and cost a fraction.
    const scale = Math.min(1, 1100 / Math.max(1, canvas.clientWidth));
    const w = Math.round(canvas.clientWidth * scale);
    const h = Math.round(canvas.clientHeight * scale);
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    gl.viewport(0, 0, w, h);
    const sky = skyAt(hour);
    const night = isNight(hour);
    const along = night ? ((hour + 24 - 17.95) % 24) / 12.15 : (hour - 6.1) / 11.85;
    gl.uniform2f(at.size, w, h);
    gl.uniform1f(at.time, 40 + now / 1000);
    gl.uniform3fv(at.top, sky.top);
    gl.uniform3fv(at.middle, sky.middle);
    gl.uniform3fv(at.horizon, sky.horizon);
    gl.uniform2f(at.sun, 0.08 + along * 0.84, 0.34 + Math.sin(along * Math.PI) * 0.56);
    gl.uniform1f(at.night, night ? 1 : 0);
    gl.uniform1f(at.density, density);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    // 30 frames a second is plenty for something this slow.
    if (!visible || document.hidden || now - last < 32) return;
    last = now;
    draw(now);
    if (state().still) cancelAnimationFrame(frame);
  };
  const seen = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
  seen.observe(canvas);
  const resized = new ResizeObserver(() => draw(last));
  resized.observe(canvas);
  frame = requestAnimationFrame(loop);
  return () => {
    cancelAnimationFrame(frame);
    seen.disconnect();
    resized.disconnect();
  };
}
