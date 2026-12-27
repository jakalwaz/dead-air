// Everything that touches the file: reading, loudness, joined sound and picture, and writing the result.
import {
  ALL_FORMATS, AudioSample, AudioSampleSink, AudioSampleSource, BlobSource, BufferTarget, CanvasSink, CanvasSource, EncodedPacketSink,
  Input, Mp4OutputFormat, Output, StreamTarget, VideoSampleSink, WebMOutputFormat, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec,
} from 'mediabunny';
import { FLOOR, STEP, lengthOf, pickRate } from './cuts.js';

export class Problem extends Error {}

const FADE = 0.008; // seconds of fade either side of a join
const NAMES = { hevc: 'HEVC (H.265)', avc: 'H.264', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', prores: 'ProRes', ac3: 'Dolby AC-3', eac3: 'Dolby E-AC-3' };
const named = (codec) => NAMES[codec] ?? (codec ? codec.toUpperCase() : 'in an older or unusual format');

export const canWork = () => 'VideoDecoder' in window && 'AudioDecoder' in window && 'VideoEncoder' in window;

export async function openClip(file) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try { return await describe(input, file); } catch (e) {
    input.dispose();
    if (e instanceof Problem) throw e;
    throw new Problem(`${file.name} could not be read. It may be damaged or only partly copied. Try copying it over again.`, { cause: e });
  }
}

async function describe(input, file) {
  if (!(await input.canRead())) throw new Problem(`${file.name} is not a video this page can open. MP4, MOV, WebM and MKV work.`);
  const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
  if (!video) throw new Problem(`${file.name} has no picture. Dead air needs a video.`);
  if (!audio) throw new Problem(`${file.name} has no sound, so there are no pauses to find.`);
  if (!(await audio.canDecode())) throw new Problem(`The sound in ${file.name} is ${named(await audio.getCodec())}, which this browser cannot play. Convert it to an MP4 with AAC sound and try again.`);
  const seen = await video.canDecode();
  const times = [];
  for await (const p of new EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) { times.push(p.timestamp); if (times.length >= 600) break; }
  const rate = pickRate(times);
  const channels = await audio.getNumberOfChannels();
  return {
    input, file, name: file.name, ...rate, fps: rate.num / rate.den,
    duration: Math.max(await video.computeDuration(), await audio.computeDuration()),
    width: await video.getDisplayWidth(), height: await video.getDisplayHeight(),
    rate: await audio.getSampleRate(), sourceChannels: channels, channels: Math.min(2, channels),
    audioSink: new AudioSampleSink(audio), videoSink: seen ? new VideoSampleSink(video) : null, video,
    pictureProblem: seen ? '' : `The picture is ${named(await video.getCodec())}, which this browser cannot show. You can still find the pauses, listen, and save a cut list. To save a video, convert the clip to H.264 first.`,
  };
}

/** Copy a decoded sample out as one or two channels. Surround keeps its centre channel, where speech lives. */
function planes(sample, channels) {
  const read = (planeIndex) => {
    const data = new Float32Array(sample.numberOfFrames);
    sample.copyTo(data, { planeIndex, format: 'f32-planar' });
    return data;
  };
  const out = Array.from({ length: channels }, (_, c) => read(c));
  if (sample.numberOfChannels < 5) return out;
  const centre = read(2);
  return out.map((p) => p.map((v, i) => (v + centre[i] * 0.707) * 0.6));
}

/** Loudness in dBFS for every STEP of the clip, read as a stream so long files do not fill memory. */
export async function measure(clip, onProgress, signal) {
  const count = Math.ceil(clip.duration / STEP), power = new Float64Array(count), seen = new Uint32Array(count);
  const per = clip.rate * STEP;
  let told = 0;
  for await (const sample of clip.audioSink.samples()) {
    try {
      signal.throwIfAborted();
      const at = Math.round(sample.timestamp * clip.rate);
      for (const plane of planes(sample, clip.channels)) for (let i = 0; i < plane.length; i++) {
        const w = Math.floor((at + i) / per);
        if (w >= 0 && w < count) { power[w] += plane[i] * plane[i]; seen[w]++; }
      }
      if (sample.timestamp - told > 5) { told = sample.timestamp; onProgress(told / clip.duration); }
    } finally { sample.close(); }
  }
  return Float32Array.from(power, (p, i) => (p > 0 ? Math.max(FLOOR, 10 * Math.log10(p / seen[i])) : FLOOR));
}

/** Small frames for the film strip. */
export async function* thumbnails(clip, count) {
  if (!clip.videoSink) return;
  const sink = new CanvasSink(clip.video, { height: 112, fit: 'fill' });
  const times = Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * clip.duration);
  let i = 0;
  for await (const r of sink.canvasesAtTimestamps(times)) { const time = times[i++]; if (r) yield { time, canvas: r.canvas }; }
}

/**
 * The tightened sound, in blocks, from `from` seconds of tightened time.
 * Playback and export both use this, so what you hear is what gets saved.
 */
export async function* joinedAudio(clip, segs, from = 0, size = 4800) {
  const { rate, channels } = clip, fade = Math.round(FADE * rate);
  const at = (t) => Math.round(t * rate);
  const parts = segs.map((s) => ({ src: at(s.start), out: at(s.out), n: at(s.out + s.end - s.start) - at(s.out) }));
  const total = at(lengthOf(segs)), first = at(from);
  const fresh = () => Array.from({ length: channels }, () => new Float32Array(size));
  let block = fresh(), base = first, p = Math.max(0, parts.findIndex((x) => x.out + x.n > first));
  if (!parts.length || first >= total) return;
  const begin = parts[p].src + Math.max(0, first - parts[p].out), end = parts.at(-1).src + parts.at(-1).n;
  // Start a little early: the first AAC packet after a jump decodes with a built-in fade.
  for await (const sample of clip.audioSink.samples(Math.max(0, begin / rate - 0.1), end / rate)) {
    const start = at(sample.timestamp), stop = start + sample.numberOfFrames;
    let data;
    try {
      while (p < parts.length && parts[p].src + parts[p].n <= start) p++;
      if (p === parts.length) break;
      if (parts[p].src < stop) data = planes(sample, channels);
    } finally { sample.close(); }
    if (!data) continue;
    for (let q = p; q < parts.length && parts[q].src < stop; q++) {
      const part = parts[q];
      const lo = Math.max(start, part.src, part.src + first - part.out), hi = Math.min(stop, part.src + part.n);
      for (let s = lo; s < hi;) {
        const out = part.out + s - part.src;
        while (out >= base + size) { yield { data: block, time: base / rate }; block = fresh(); base += size; }
        const run = Math.min(hi - s, base + size - out);
        for (let c = 0; c < channels; c++) for (let k = 0; k < run; k++) {
          const into = s + k - part.src, edge = Math.min(into, part.n - 1 - into);
          block[c][out - base + k] = data[c][s - start + k] * (edge < fade ? Math.sin((edge / fade) * Math.PI / 2) ** 2 : 1);
        }
        s += run;
      }
    }
  }
  for (; base < total; base += size, block = fresh()) yield { data: block.map((b) => b.subarray(0, Math.min(size, total - base))), time: base / rate };
}

/** The tightened picture at a steady frame rate. Uneven phone footage comes out even. */
export async function* joinedFrames(clip, segs, from = 0) {
  const { fps } = clip;
  let n = from;
  const times = (function* () {
    for (const s of segs) {
      const a = Math.round(s.out * fps), len = Math.round((s.end - s.start) * fps);
      for (let k = Math.max(0, from - a); k < len; k++) yield s.start + (k + 0.5) / fps; // aim for the middle of the frame
    }
  })();
  for await (const sample of clip.videoSink.samplesAtTimestamps(times)) yield { n: n++, sample };
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/** MP4 with H.264 where the browser can, otherwise WebM. Very large frames are scaled down if they will not encode. */
export async function pickFormat(clip) {
  const scales = [1, 1920 / Math.max(clip.width, clip.height), 1280 / Math.max(clip.width, clip.height)].filter((s) => s <= 1);
  for (const [mp4, codecs, sounds] of [[true, ['avc'], ['aac', 'opus']], [false, ['vp9', 'vp8'], ['opus']]]) {
    const sound = await getFirstEncodableAudioCodec(sounds, { numberOfChannels: clip.channels, sampleRate: outputRate(clip.rate) });
    for (const scale of scales) {
      const width = even(clip.width * scale), height = even(clip.height * scale);
      const bitrate = Math.round(Math.max(1.5e6, Math.min(4e7, width * height * clip.fps * 0.13)));
      const codec = sound && await getFirstEncodableVideoCodec(codecs, { width, height, bitrate });
      if (codec) return { mp4, codec, sound, width, height, bitrate, scaled: scale < 1 };
    }
  }
  throw new Problem('This browser cannot write video files. Open this page in a current Chrome or Edge, or save a cut list instead.');
}

const outputRate = (rate) => (rate === 44100 ? 44100 : 48000); // the two rates every encoder takes

export async function exportVideo(clip, segs, format, { file, onProgress, signal }) {
  const canvas = new OffscreenCanvas(format.width, format.height), ctx = canvas.getContext('2d', { alpha: false });
  const picture = new CanvasSource(canvas, { codec: format.codec, bitrate: format.bitrate, keyFrameInterval: 2 });
  const sound = new AudioSampleSource({ codec: format.sound, bitrate: 160000, transform: { sampleRate: outputRate(clip.rate) } });
  const output = new Output({
    format: format.mp4 ? new Mp4OutputFormat({ fastStart: file ? false : 'in-memory' }) : new WebMOutputFormat(),
    target: file ? new StreamTarget(file, { chunked: true }) : new BufferTarget(),
  });
  output.addVideoTrack(picture, { frameRate: clip.fps });
  output.addAudioTrack(sound);
  const total = Math.round(lengthOf(segs) * clip.fps);
  const drawAll = async () => {
    for await (const { n, sample } of joinedFrames(clip, segs)) {
      try { signal.throwIfAborted(); sample?.draw(ctx, 0, 0, format.width, format.height); } finally { sample?.close(); }
      await picture.add(n / clip.fps, 1 / clip.fps);
      if (n % 10 === 0) onProgress(n / total);
    }
    picture.close();
  };
  const soundAll = async () => {
    for await (const { data, time } of joinedAudio(clip, segs)) {
      signal.throwIfAborted();
      const length = data[0].length, joined = new Float32Array(length * data.length);
      data.forEach((d, c) => joined.set(d, c * length));
      const sample = new AudioSample({ data: joined, format: 'f32-planar', numberOfChannels: data.length, sampleRate: clip.rate, timestamp: time });
      try { await sound.add(sample); } finally { sample.close(); }
    }
    sound.close();
  };
  try {
    await output.start();
    await Promise.all([drawAll(), soundAll()]);
    await output.finalize();
  } catch (e) { await output.cancel().catch(() => {}); throw e; }
  return file ? null : new Blob([output.target.buffer], { type: format.mp4 ? 'video/mp4' : 'video/webm' });
}
