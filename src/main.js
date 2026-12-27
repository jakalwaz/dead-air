import { autoThreshold, buildCuts, findSilences, keptSegments, lengthOf, moveEdge, withEdit } from './cuts.js';
import { EXAMPLE, drawExample, exampleLoudness, makeExample } from './example.js';
import { toEdl, toFcpxml } from './lists.js';
import { Problem, canWork, exportVideo, measure, openClip, pickFormat, thumbnails } from './media.js';
import { createPlayer } from './player.js';
import { clock, createTimeline } from './timeline.js';

const $ = (id) => document.getElementById(id);
const DEFAULTS = { threshold: -40, pause: 0.45, breath: 0.1 };
const NO_CODECS = 'This browser cannot open up video files. Use a current version of Chrome, Edge, Firefox or Safari on a computer.';
const BIG = 250e6; // bytes; past this the export is written straight to disk

let clip = null, cuts = [], segs = [], picked = null, playing = false, version = 'tight', held = null, job = null;
let state = { settings: DEFAULTS, edits: [] }, past = [], future = [];

const say = (text = '') => { $('status').textContent = text; };
const failed = (e) => {
  if (e?.name === 'AbortError') return;
  if (e instanceof Problem) return say(e.message);
  console.error(e);
  say(e?.name === 'QuotaExceededError' ? 'There is not enough free space to save this video.' : 'Something went wrong with this video. Reload the page and try again, or try another file.');
};

const timeline = createTimeline({ scroller: $('scroller'), canvas: $('strip'), pins: $('pins'), head: $('head') }, {
  onToggle: (at) => {
    const cut = cuts.find((c) => c.at === at), old = state.edits.find((e) => e.at === at);
    commit({ ...state, edits: withEdit(state.edits, { ...old, at, keep: !cut.keep }) });
  },
  onEdge: (at, edge, time) => { held ??= state; change({ ...state, edits: withEdit(state.edits, moveEdge(cuts, at, edge, time, clip)) }); },
  onEdgeDone: settle,
  onSeek: (t) => { if (!clip.demo) player.seek(t); },
  onPick: (at) => { picked = at; hint(); },
});

const player = createPlayer($('picture'), {
  onTime: (t) => { timeline.setPosition(t, playing); $('head').setAttribute('aria-valuenow', t.toFixed(2)); $('head').setAttribute('aria-valuetext', clock(t, true)); },
  onState: (on) => { playing = on; $('play').textContent = on ? 'Pause' : 'Play'; },
  onError: failed,
});

// State: change() shows something new, settle() makes it one undo step.
function change(next) { state = next; if (!job) say(); refresh(); }
function settle() { if (held && held !== state) { past = [...past, held]; future = []; } held = null; undoButtons(); }
function commit(next) { held ??= state; change(next); settle(); }
function step(from, to) { if (!from.length) return [from, to]; const next = from.at(-1), other = [...to, state]; change(next); return [from.slice(0, -1), other]; }
function undo() { settle(); [past, future] = step(past, future); undoButtons(); }
function redo() { [future, past] = step(future, past); undoButtons(); }
function undoButtons() { $('undo').disabled = !past.length; $('redo').disabled = !future.length; }

function refresh() {
  const { settings, edits } = state;
  cuts = buildCuts(findSilences(clip.db, settings.threshold, settings.pause), edits, { ...clip, breath: settings.breath });
  segs = keptSegments(cuts, clip.duration, clip.fps);
  timeline.setCuts(cuts, settings.threshold);
  if (clip.demo) return hint();
  player.setSegments(version === 'tight' ? segs : keptSegments([], clip.duration, clip.fps));
  const gone = cuts.filter((c) => !c.keep), left = lengthOf(segs), was = clock(clip.duration), now = clock(left);
  $('times').classList.toggle('same', !gone.length);
  $('was').textContent = was; $('now').textContent = segs.length ? now : 'nothing';
  $('tally').textContent = !segs.length ? 'Everything is under the line. Lower the first slider.'
    : !gone.length ? 'No pauses to cut at these settings. Raise the first slider or shorten the second.'
      : `${gone.length} ${gone.length === 1 ? 'pause' : 'pauses'} cut, ${clip.duration - left < 90 ? `${(clip.duration - left).toFixed(1)} seconds` : clock(clip.duration - left)} gone.`;
  for (const [id, text] of [['threshold', `${settings.threshold} dB`], ['pause', `${settings.pause.toFixed(2)} s`], ['breath', `${settings.breath.toFixed(2)} s`]]) {
    $(id).value = settings[id]; $(`${id}-out`).textContent = text; $(id).setAttribute('aria-valuetext', text);
  }
  $('export').disabled = !segs.length || !clip.videoSink || Boolean(job);
  $('edl').disabled = $('fcpxml').disabled = !segs.length;
  hint();
}

function hint() {
  const cut = cuts.find((c) => c.at === picked), touch = matchMedia('(pointer: coarse)').matches;
  if (cut) $('hint').textContent = `${(cut.end - cut.start).toFixed(2)} seconds at ${clock(cut.start, true)}, ${cut.keep ? 'kept' : 'cut'}.${touch ? '' : ' Arrow keys move its start, shift and arrows its end.'}`;
  else if (clip.demo) $('hint').textContent = `The example: ${Math.round(clip.duration)} seconds becomes ${Math.round(lengthOf(segs))}. ${touch ? 'Tap' : 'Click'} a hanging piece to put it back.`;
  else $('hint').textContent = cuts.length ? `${touch ? 'Tap' : 'Click'} a hanging piece to put it back, or drag its edges.` : '';
}

/** Run one long thing at a time, with a progress bar and a way out. */
async function work(text, task) {
  job?.abort();
  const mine = job = new AbortController();
  say(); $('working-text').textContent = text; $('progress').value = 0; $('working').hidden = false; $('export').disabled = true;
  try {
    return await task({ signal: mine.signal, onProgress: (p) => { if (job === mine) $('progress').value = p; } });
  } catch (e) { if (!mine.signal.aborted) failed(e); return null; } finally {
    if (job === mine) { job = null; $('working').hidden = true; if (clip && !clip.demo) $('export').disabled = !segs.length || !clip.videoSink; }
  }
}

const show = (view) => { document.body.dataset.view = view; };

async function open(file) {
  player.stop();
  if (!canWork()) return say(NO_CODECS);
  const next = await work(`Listening to ${file.name}`, async (on) => {
    const opened = await openClip(file);
    try { return { ...opened, db: await measure(opened, on.onProgress, on.signal) }; } catch (e) { opened.input.dispose(); throw e; }
  });
  if (!next) return;
  player.unload();
  clip?.input?.dispose();
  clip = next; past = []; future = []; held = null; picked = null; version = 'tight';
  state = { settings: { ...DEFAULTS, threshold: autoThreshold(clip.db) }, edits: [] };
  document.querySelector('[name=which][value=tight]').checked = true;
  $('file').textContent = clip.name; $('unseen').textContent = clip.pictureProblem; $('unseen').hidden = !clip.pictureProblem;
  $('bench').classList.toggle('wide', clip.width > clip.height);
  $('head').setAttribute('aria-valuemax', clip.duration.toFixed(2));
  show('edit');
  player.load(clip); timeline.load(clip); timeline.setPosition(0); refresh(); undoButtons();
  if (clip.db.every((v) => v < -75)) say('The sound in this video is silent all the way through, so there is nothing to keep.');
  const mine = clip;
  try { for await (const { canvas } of thumbnails(clip, 48)) { if (clip !== mine) return; timeline.addThumb(canvas); } } catch (e) { if (clip === mine) failed(e); }
}

async function saveVideo() {
  player.stop();
  const mine = clip, keep = segs;
  const size = lengthOf(keep) * mine.width * mine.height * mine.fps * 0.13 / 8;
  let file = null;
  const base = mine.name.replace(/\.[^.]+$/, '');
  const done = await work('Saving the tightened video', async (on) => {
    const format = await pickFormat(mine), name = `${base} tightened.${format.mp4 ? 'mp4' : 'webm'}`;
    if (size > BIG && window.showSaveFilePicker) file = await (await window.showSaveFilePicker({ suggestedName: name })).createWritable();
    const blob = await exportVideo(mine, keep, format, { file, ...on });
    return { format, name, blob };
  });
  if (!done) return;
  if (done.blob) download(done.blob, done.name);
  const notes = [done.format.scaled && `It was scaled to ${done.format.width} by ${done.format.height} because this browser cannot write it any larger.`,
    !done.format.mp4 && 'This browser cannot write MP4, so it is a WebM.', done.format.mp4 && done.format.sound === 'opus' && 'Its sound is Opus, which some phones and editors will not play. Chrome or Edge on Windows or Mac writes AAC.'];
  say([`Saved ${done.name}, ${clock(lengthOf(keep))} long.`, ...notes].filter(Boolean).join(' '));
}

function download(blob, name) {
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

function saveList(make, type) {
  download(new Blob([make(segs, clip)], { type: 'text/plain' }), `${clip.name.replace(/\.[^.]+$/, '')}.${type}`);
  say(`Saved the cut list. Put it next to ${clip.name} and import it in your editor.${clip.varies ? ' This clip has an uneven frame rate, which editors handle differently, so check the first few cuts.' : ''}`);
}

const choose = () => $('picker').click();
$('choose').onclick = $('another').onclick = choose;
$('picker').onchange = (e) => { const [file] = e.target.files; e.target.value = ''; if (file) open(file); };
$('example').onclick = async () => {
  if (!canWork()) return say(NO_CODECS);
  const file = await work('Filming the example', (on) => makeExample(on.onProgress, on.signal));
  if (file) open(file);
};
$('play').onclick = $('picture').onclick = () => player.toggle();
$('undo').onclick = undo; $('redo').onclick = redo;
$('export').onclick = saveVideo;
$('cancel').onclick = () => { job?.abort(); say(); };
$('edl').onclick = () => saveList(toEdl, 'edl');
$('fcpxml').onclick = () => saveList(toFcpxml, 'fcpxml');
$('in').onclick = () => timeline.zoomBy(1.6); $('out').onclick = () => timeline.zoomBy(1 / 1.6);
$('which').onchange = (e) => { version = e.target.value; refresh(); };
for (const id of ['threshold', 'pause', 'breath']) {
  $(id).oninput = (e) => { held ??= state; change({ ...state, settings: { ...state.settings, [id]: Number(e.target.value) } }); };
  $(id).onchange = settle;
}

addEventListener('keydown', (e) => {
  if (!clip || clip.demo) return;
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) { e.preventDefault(); if (key === 'y' || e.shiftKey) redo(); else undo(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (key === ' ' && !e.target.closest('button, input')) { e.preventDefault(); player.toggle(); }
  const way = { arrowleft: -1, arrowright: 1 }[key];
  if (way && !e.target.closest('input')) { e.preventDefault(); player.seek(Math.max(0, Math.min(clip.duration, player.position + way * (e.shiftKey ? 1 : 1 / clip.fps)))); }
});

let over = 0;
const carriesFile = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => { if (carriesFile(e)) { over++; $('drop').hidden = false; } });
addEventListener('dragleave', (e) => { if (carriesFile(e) && --over <= 0) { over = 0; $('drop').hidden = true; } });
addEventListener('dragover', (e) => { if (carriesFile(e)) e.preventDefault(); });
addEventListener('drop', (e) => { if (!carriesFile(e)) return; e.preventDefault(); over = 0; $('drop').hidden = true; const [file] = e.dataTransfer.files; if (file) open(file); });

function welcome() {
  clip = { ...EXAMPLE, demo: true, db: exampleLoudness() };
  state = { settings: { ...DEFAULTS, threshold: autoThreshold(clip.db) }, edits: [] };
  timeline.load(clip);
  for (let i = 0; i < 48; i++) {
    const canvas = new OffscreenCanvas(63, 112);
    drawExample(canvas.getContext('2d'), 63, 112, ((i + 0.5) / 48) * clip.duration);
    timeline.addThumb(canvas);
  }
  timeline.setCuts([], state.settings.threshold);
  setTimeout(() => { if (clip.demo) refresh(); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900);
  if (!canWork()) say(NO_CODECS);
}
welcome();
