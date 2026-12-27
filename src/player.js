// Plays the kept stretches back to back. Sound drives the clock, picture follows it.
import { lengthOf, toSource, toOutput } from './cuts.js';
import { joinedAudio, joinedFrames } from './media.js';

const AHEAD = 0.8; // seconds of sound queued in advance
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export function createPlayer(canvas, { onTime, onState, onError }) {
  const ctx = canvas.getContext('2d', { alpha: false });
  let clip = null, segs = [], position = 0; // position is in source time
  let audio = null, run = null, seeking = null;

  const draw = (sample) => { if (sample) sample.draw(ctx, 0, 0, canvas.width, canvas.height); };

  async function show() { // draw the frame at the current position; only the latest request matters
    if (seeking || !clip?.videoSink) { if (seeking) seeking.again = true; return; }
    seeking = { again: false };
    const target = clip;
    try {
      const sample = await target.videoSink.getSample(position + 0.5 / target.fps);
      try { if (target === clip && !run) draw(sample); } finally { sample?.close(); }
    } catch (e) { if (target === clip) onError(e); }
    const { again } = seeking;
    seeking = null;
    if (again) show();
  }

  function stop() {
    if (!run) return;
    run.stopped = true;
    for (const node of run.nodes) node.stop();
    run = null;
    onState(false);
  }

  async function sound(me, from) {
    for await (const { data, time } of joinedAudio(clip, segs, from)) {
      while (!me.stopped && me.zero + time - from > audio.currentTime + AHEAD) await pause(60);
      if (me.stopped) return;
      const buffer = audio.createBuffer(data.length, data[0].length, clip.rate);
      data.forEach((d, c) => buffer.copyToChannel(d, c));
      const node = new AudioBufferSourceNode(audio, { buffer });
      node.connect(audio.destination);
      const due = me.zero + time - from, late = audio.currentTime - due;
      if (late < buffer.duration) node.start(Math.max(due, audio.currentTime), Math.max(0, late));
      me.nodes.add(node);
      node.onended = () => me.nodes.delete(node);
    }
  }

  async function picture(me, from) {
    if (!clip.videoSink) return;
    const { fps } = clip, first = Math.floor(from * fps + 1e-6);
    for await (const { n, sample } of joinedFrames(clip, segs, first)) {
      try {
        while (!me.stopped && n / fps - from > me.now()) await new Promise(requestAnimationFrame);
        if (me.stopped) return;
        if (me.now() < (n + 2) / fps - from || n % 8 === 0) draw(sample); // behind: skip most frames to catch up
      } finally { sample?.close(); }
    }
  }

  async function play() {
    if (run || !clip || !segs.length) return;
    let from = toOutput(segs, position);
    const total = lengthOf(segs);
    if (from > total - 0.05) from = 0;
    if (audio?.sampleRate !== clip.rate) { audio?.close(); audio = new AudioContext({ sampleRate: clip.rate }); }
    const me = { stopped: false, nodes: new Set(), zero: Infinity, now: () => audio.currentTime - me.zero - (audio.outputLatency || 0) };
    run = me;
    onState(true);
    await audio.resume();
    if (me.stopped) return;
    me.zero = audio.currentTime + 0.12;
    const fail = (e) => { if (!me.stopped) { stop(); onError(e); } };
    sound(me, from).catch(fail);
    picture(me, from).catch(fail);
    const tick = () => {
      if (me.stopped) return;
      const t = Math.min(total, from + Math.max(0, me.now()));
      position = toSource(segs, t);
      onTime(position);
      if (t >= total) stop(); else requestAnimationFrame(tick);
    };
    tick();
  }

  let restart = 0;
  return {
    load(next) { stop(); clip = next; position = 0; const long = Math.max(next.width, next.height), scale = Math.max(1280, Math.min(1920, long)) / long; canvas.width = next.width * scale; canvas.height = next.height * scale; show(); },
    setSegments(next) {
      segs = next;
      if (!run) return;
      clearTimeout(restart);
      restart = setTimeout(() => { if (run) { stop(); play(); } }, 140);
    },
    seek(t) { const was = Boolean(run); stop(); position = t; onTime(t); if (was) { clearTimeout(restart); restart = setTimeout(play, 140); } else show(); },
    toggle() { clearTimeout(restart); if (run) stop(); else play(); },
    stop,
    unload() { stop(); clip = null; },
    get position() { return position; },
  };
}
