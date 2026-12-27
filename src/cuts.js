// Pure maths: where the quiet is, what gets cut, and how source time maps to tightened time. No DOM in here.
export const STEP = 0.01; // seconds per loudness reading
export const FLOOR = -100;
const BLIP = 0.03; // a noise shorter than this inside a pause is a click, not speech

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];

/** Pick a starting line between the room noise and the talking. */
export function autoThreshold(db) {
  if (!db.length) return -40;
  const sorted = Float32Array.from(db).sort();
  const room = percentile(sorted, 0.1), speech = percentile(sorted, 0.95);
  return Math.round(Math.max(-60, Math.min(-15, Math.max(speech - 30, Math.min(speech - 18, room + 0.35 * (speech - room))))));
}

/** Runs of readings under the line that last at least minPause seconds. */
export function findSilences(db, threshold, minPause, step = STEP) {
  const runs = [];
  let start = -1;
  for (let i = 0; i <= db.length; i++) {
    const quiet = i < db.length && db[i] < threshold;
    if (quiet && start < 0) start = i;
    if (!quiet && start >= 0) {
      const last = runs.at(-1);
      if (last && (start - last[1]) * step < BLIP) runs[runs.length - 1] = [last[0], i];
      else runs.push([start, i]);
      start = -1;
    }
  }
  return runs.map(([a, b]) => ({ start: a * step, end: b * step })).filter((r) => r.end - r.start >= minPause - 1e-9);
}

/**
 * Turn silences into cuts on frame boundaries.
 * edits: [{ at, keep?, start?, end? }]. `at` is the middle of the pause an edit was made on, so it survives slider changes.
 */
export function buildCuts(silences, edits, { breath, duration, fps }) {
  const snap = (t) => Math.round(t * fps) / fps;
  const end = snap(duration), least = 2 / fps - 1e-9;
  const moved = edits.filter((e) => e.start !== undefined).map((e) => ({ at: e.at, start: snap(e.start), end: Math.min(end, snap(e.end)), keep: Boolean(e.keep), moved: true }));
  const found = silences.flatMap((s) => {
    const from = s.start <= 0.02 ? 0 : snap(s.start + breath);
    const to = s.end >= duration - 0.05 ? end : Math.min(end, snap(s.end - breath));
    if (to - from < least || moved.some((m) => m.start < to && m.end > from || m.at >= s.start && m.at <= s.end)) return [];
    const edit = edits.find((e) => e.start === undefined && e.at >= s.start && e.at <= s.end);
    return [{ at: edit?.at ?? (s.start + s.end) / 2, start: from, end: to, keep: Boolean(edit?.keep), moved: false }];
  });
  return [...found, ...moved].sort((a, b) => a.start - b.start);
}

/** The kept stretches: source start and end, plus where each lands in the tightened video. */
export function keptSegments(cuts, duration, fps) {
  const total = Math.round(duration * fps) / fps;
  const segs = [];
  let at = 0, out = 0;
  const push = (to) => { if (to - at > 0.5 / fps) { segs.push({ start: at, end: to, out }); out += to - at; } };
  for (const c of cuts) if (!c.keep) { push(c.start); at = Math.max(at, c.end); }
  push(total);
  return segs;
}

export const lengthOf = (segs) => (segs.length ? segs.at(-1).out + segs.at(-1).end - segs.at(-1).start : 0);

export function toSource(segs, out) {
  const s = segs.findLast((x) => x.out <= out + 1e-9) ?? segs[0];
  return s ? Math.min(s.end, s.start + Math.max(0, out - s.out)) : 0;
}

/** Times inside a cut land on the join. */
export function toOutput(segs, src) {
  const s = segs.findLast((x) => x.start <= src + 1e-9);
  return s ? s.out + Math.min(src, s.end) - s.start : 0;
}

/** Move one edge of a cut without crossing its neighbours or making it shorter than two frames. */
export function moveEdge(cuts, at, edge, time, { duration, fps }) {
  const i = cuts.findIndex((c) => c.at === at), cut = cuts[i], least = 2 / fps;
  const low = cuts[i - 1]?.end ?? 0, high = cuts[i + 1]?.start ?? duration;
  return edge === 'start'
    ? { at, keep: cut.keep, start: Math.max(low, Math.min(time, cut.end - least)), end: cut.end }
    : { at, keep: cut.keep, start: cut.start, end: Math.min(high, Math.max(time, cut.start + least)) };
}

export const withEdit = (edits, edit) => [...edits.filter((e) => e.at !== edit.at), edit];

const RATES = [[24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1], [50, 1], [60000, 1001], [60, 1]];

/** The frame rate to work at, from the gaps between frames. Phones wobble, so take the middle gap and round to a real rate. */
export function pickRate(times) {
  const sorted = [...times].sort((a, b) => a - b);
  const gaps = sorted.slice(1).map((t, i) => t - sorted[i]).filter((g) => g > 1e-4).sort((a, b) => a - b);
  if (!gaps.length) return { num: 30, den: 1, varies: false };
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length, middle = gaps[gaps.length >> 1];
  const varies = gaps.at(-1) - gaps[0] > middle * 0.2;
  const raw = Math.min(60, 1 / (varies ? middle : mean));
  const near = RATES.map((r) => [Math.abs(r[0] / r[1] - raw) / raw, r]).sort((a, b) => a[0] - b[0])[0];
  const limit = varies ? 0.05 : 0.004;
  const [num, den] = near[0] < limit ? near[1] : [Math.max(1, Math.round(raw * 1000)), 1000];
  return { num, den, varies };
}
