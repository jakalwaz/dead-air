// The built-in clip: a tape machine with stage fright, drawn and voiced in code.
import { AudioSample, AudioSampleSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, WebMOutputFormat } from 'mediabunny';
import { FLOOR, STEP } from './cuts.js';
import { pickFormat } from './media.js';

export const EXAMPLE = { width: 720, height: 1280, fps: 30, num: 30, den: 1, rate: 48000, channels: 1, sourceChannels: 1 };

// [silence before it in seconds, words, vowels it babbles]
const SCRIPT = [
  [0.9, 'Okay, so', 'oei'], [1.3, 'I had a whole plan for this video', 'aiaaoaoieo'], [0.25, 'a really good one', 'aieuo'],
  [2.1, 'and then you pressed record', 'aeueeo'], [1.7, 'um', 'u'], [1.4, 'and now I am just', 'aaiau'], [0.3, 'standing here', 'aiie'],
  [2.6, 'which is fine', 'iia'], [0.8, 'people love a pause', 'ioaao'], [1.9, 'they do not', 'eoo'], [1.1, 'so cut this bit out, please', 'ouiaaie'], [1.6, 'thanks', 'a'],
];
const FORMANTS = { a: [760, 1250, 2600], e: [500, 1850, 2550], i: [310, 2150, 2900], o: [470, 880, 2500], u: [340, 760, 2350] };
const SYLLABLE = 0.185, TAIL = 1.4;

let clock = 0;
const LINES = SCRIPT.map(([gap, words, vowels]) => { const start = clock + gap; clock = start + vowels.length * SYLLABLE; return { start, end: clock, words, vowels }; });
EXAMPLE.duration = Math.round((clock + TAIL) * EXAMPLE.fps) / EXAMPLE.fps;

function noise(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2147483648 - 1; }; }

function sing(out, line) {
  const { rate } = EXAMPLE, hiss = noise(line.words.length + 7), n = Math.round(SYLLABLE * rate);
  let phase = 0;
  const memory = [[0, 0], [0, 0], [0, 0]];
  [...line.vowels].forEach((vowel, v) => {
    const from = Math.round((line.start + v * SYLLABLE) * rate), last = v === line.vowels.length - 1;
    const poles = FORMANTS[vowel].map((f, i) => { const r = Math.exp(-Math.PI * (70 + i * 50) / rate); return [2 * r * Math.cos(2 * Math.PI * f / rate), -r * r, (1 - r) * [1, 0.7, 0.35][i]]; });
    for (let i = 0; i < n; i++) {
      const u = i / n, pitch = 150 * (1 + 0.16 * Math.sin(v * 1.9 + u * 2)) * (last ? 1 - 0.2 * u : 1);
      phase = (phase + pitch / rate) % 1;
      const source = (1 - 2 * phase) + hiss() * (u < 0.16 ? 0.9 : 0.04);
      let sum = 0;
      poles.forEach(([a, b, g], k) => { const m = memory[k], y = g * source * 6 + a * m[0] + b * m[1]; m[1] = m[0]; m[0] = y; sum += y; });
      const shape = Math.min(1, u / 0.12) * Math.min(1, (1 - u) / (last ? 0.45 : 0.2)) * (0.25 + 0.75 * Math.abs(Math.sin(v * 2.3 + line.start * 5 + 1)));
      out[from + i] += Math.tanh(sum * shape * 0.5) * 0.55;
    }
  });
}

let voice;
export function exampleSound() {
  if (voice) return voice;
  const hiss = noise(3);
  voice = Float32Array.from({ length: Math.round(EXAMPLE.duration * EXAMPLE.rate) }, () => hiss() * 0.0011);
  for (const line of LINES) sing(voice, line);
  return voice;
}

let loudness;
export function exampleLoudness() {
  if (loudness) return loudness;
  const pcm = exampleSound(), w = EXAMPLE.rate * STEP;
  loudness = Float32Array.from({ length: Math.floor(pcm.length / w) }, (_, i) => {
    let sum = 0;
    for (let k = i * w; k < (i + 1) * w; k++) sum += pcm[k] * pcm[k];
    return Math.max(FLOOR, 10 * Math.log10(sum / w));
  });
  return loudness;
}

/** One frame of the clip at time t, drawn at any size. */
export function drawExample(ctx, w, h, t) {
  const db = exampleLoudness(), level = Math.max(0, Math.min(1, (db[Math.min(db.length - 1, Math.floor(t / STEP))] + 45) / 33));
  const line = LINES.find((l) => t >= l.start && t < l.end + 0.15), next = LINES.find((l) => l.start > t);
  const spoken = LINES.reduce((sum, l) => sum + Math.max(0, Math.min(t, l.end) - l.start), 0);
  const waiting = !line, since = t - (LINES.findLast((l) => l.end <= t)?.end ?? 0);
  ctx.save();
  ctx.scale(w / 720, h / 1280);
  ctx.fillStyle = '#e9a13b'; ctx.fillRect(0, 0, 720, 1280);
  ctx.fillStyle = '#d58a2a'; ctx.fillRect(0, 930, 720, 350);
  const sway = waiting ? 0 : Math.sin(spoken * 9) * 5;
  ctx.translate(360, 600 + sway);
  ctx.fillStyle = '#b26f1c'; ctx.beginPath(); ctx.ellipse(0, 372 - sway, 270, 24, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#3a1a14'; for (const x of [-170, 120]) ctx.fillRect(x, 320, 50, 46 - sway);
  ctx.beginPath(); ctx.roundRect(-270, -330, 540, 660, 46); ctx.fill();
  ctx.fillStyle = '#d9e6ec'; ctx.beginPath(); ctx.roundRect(-242, -302, 484, 604, 26); ctx.fill();
  // Reels for eyes: they turn while it talks and wander while it does not.
  const look = waiting && since > 0.5 ? Math.sin((since - 0.5) * 2.4) * 17 : 0;
  const blink = waiting && (since % 1.25) > 0.95 && (since % 1.25) < 1.08;
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(side * 118, -130);
    ctx.fillStyle = '#5c2a1e'; ctx.beginPath(); ctx.arc(0, 0, side < 0 ? 106 - t * 0.7 : 88 + t * 0.7, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, 66, 0, 7); ctx.fill();
    if (blink) { ctx.fillStyle = '#5c2a1e'; ctx.fillRect(-68, -7, 136, 14); } else {
      ctx.translate(look, 0);
      ctx.rotate(spoken * 5);
      ctx.fillStyle = '#3a1a14'; ctx.beginPath(); ctx.arc(0, 0, 38, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; for (let k = 0; k < 3; k++) { ctx.rotate(Math.PI * 2 / 3); ctx.beginPath(); ctx.arc(0, -20, 7.5, 0, 7); ctx.fill(); }
    }
    ctx.restore();
  }
  ctx.strokeStyle = '#5c2a1e'; ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(-205, -70); ctx.lineTo(-90, 60); ctx.moveTo(205, -70); ctx.lineTo(90, 60); ctx.stroke();
  const open = waiting ? 7 : 12 + level * 112;
  ctx.fillStyle = '#3a1a14'; ctx.beginPath(); ctx.roundRect(-92, 118 - open / 2, 184, open, Math.min(46, open / 2)); ctx.fill();
  if (open > 60) { ctx.fillStyle = '#d9583b'; ctx.beginPath(); ctx.ellipse(0, 118 + open / 2 - 16, 46, 13, 0, 0, 7); ctx.fill(); }
  if (waiting && next && next.start - t < 1.4 && since > 0.6) { ctx.fillStyle = '#8fc3dd'; ctx.beginPath(); ctx.ellipse(212, -225 + since * 14, 11, 17, 0, 0, 7); ctx.fill(); }
  if (line) {
    ctx.font = '700 46px "Archivo Variable", sans-serif'; ctx.textAlign = 'center';
    const width = ctx.measureText(line.words).width, size = Math.min(1, 600 / width);
    ctx.translate(0, 505 - sway); ctx.scale(size, size);
    ctx.fillStyle = '#fff'; ctx.fillRect(-width / 2 - 28, -54, width + 56, 80);
    ctx.fillStyle = '#3a1a14'; ctx.fillText(line.words, 0, 2);
  }
  ctx.restore();
}

export async function makeExample(onProgress, signal) {
  const format = await pickFormat(EXAMPLE), canvas = new OffscreenCanvas(format.width, format.height), ctx = canvas.getContext('2d', { alpha: false });
  const picture = new CanvasSource(canvas, { codec: format.codec, bitrate: 3e6, keyFrameInterval: 1 });
  const sound = new AudioSampleSource({ codec: format.sound, bitrate: 128000 });
  const output = new Output({ format: format.mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(), target: new BufferTarget() });
  output.addVideoTrack(picture, { frameRate: EXAMPLE.fps });
  output.addAudioTrack(sound);
  await output.start();
  const pcm = exampleSound(), total = Math.round(EXAMPLE.duration * EXAMPLE.fps), per = EXAMPLE.rate / EXAMPLE.fps;
  for (let n = 0; n < total; n++) {
    if (signal.aborted) { await output.cancel(); signal.throwIfAborted(); }
    drawExample(ctx, format.width, format.height, n / EXAMPLE.fps);
    const sample = new AudioSample({ data: pcm.slice(n * per, (n + 1) * per), format: 'f32-planar', numberOfChannels: 1, sampleRate: EXAMPLE.rate, timestamp: n / EXAMPLE.fps });
    await Promise.all([picture.add(n / EXAMPLE.fps, 1 / EXAMPLE.fps), sound.add(sample)]);
    sample.close();
    if (n % 20 === 0) onProgress(n / total);
  }
  await output.finalize();
  return new File([output.target.buffer], format.mp4 ? 'stage-fright.mp4' : 'stage-fright.webm', { type: format.mp4 ? 'video/mp4' : 'video/webm' });
}
