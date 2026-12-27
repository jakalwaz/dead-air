import test from 'node:test';
import assert from 'node:assert/strict';
import { STEP, autoThreshold, buildCuts, findSilences, keptSegments, lengthOf, moveEdge, pickRate, toOutput, toSource, withEdit } from '../src/cuts.js';
import { toEdl, toFcpxml } from '../src/lists.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
/** Loudness readings from [seconds, dB] runs. */
const track = (...runs) => Float32Array.from(runs.flatMap(([s, db]) => Array(Math.round(s / STEP)).fill(db)));
const clip = { duration: 13, fps: 30, breath: 0.1 };
const db = track([1, -65], [2, -15], [2, -65], [1.5, -15], [2.5, -65], [2, -15], [2, -65]);
const standard = () => buildCuts(findSilences(db, -40, 0.4), [], clip);

test('finds the pauses and leaves breathing room only next to speech', () => {
  const cuts = standard();
  assert.deepEqual(cuts.map((c) => [c.start, c.end].map((t) => +t.toFixed(3))), [[0, 0.9], [3.1, 4.9], [6.6, 8.9], [11.1, 13]]);
  near(lengthOf(keptSegments(cuts, 13, 30)), 6.1);
});

test('short pauses stay, and a click inside a pause does not split it', () => {
  assert.equal(findSilences(track([1, -15], [0.3, -65], [1, -15]), -40, 0.4).length, 0);
  assert.equal(findSilences(track([1, -15], [0.5, -65], [0.02, -15], [0.5, -65], [1, -15]), -40, 0.9).length, 1);
});

test('the automatic line sits between room noise and speech', () => {
  assert.ok(autoThreshold(db) > -65 && autoThreshold(db) < -15);
  assert.equal(findSilences(track([10, -14]), autoThreshold(track([10, -14])), 0.3).length, 0);
  assert.equal(autoThreshold(new Float32Array()), -40);
});

test('every cut and segment lands on a frame', () => {
  const fps = 30000 / 1001;
  for (const c of buildCuts(findSilences(db, -40, 0.4), [], { ...clip, fps })) for (const t of [c.start, c.end]) near(t * fps, Math.round(t * fps));
});

test('source and tightened time map both ways', () => {
  const segs = keptSegments(standard(), 13, 30);
  near(toOutput(segs, 5.5), 2.8); near(toSource(segs, 2.8), 5.5);
  near(toOutput(segs, 4), 2.2); // inside a cut: the join
  near(toOutput(segs, 0), 0);
  for (let t = 0; t < 6; t += 0.37) near(toOutput(segs, toSource(segs, t)), t);
});

test('a kept pause stays kept when the sliders move', () => {
  const at = standard()[1].at, edits = withEdit([], { at, keep: true });
  for (const breath of [0, 0.1, 0.3]) assert.equal(buildCuts(findSilences(db, -40, 0.4), edits, { ...clip, breath }).filter((c) => c.keep).length, 1);
  near(lengthOf(keptSegments(buildCuts(findSilences(db, -40, 0.4), edits, clip), 13, 30)), 7.9);
});

test('a dragged edge stops at its neighbours, survives slider changes, and never doubles up', () => {
  const cuts = standard(), at = cuts[1].at;
  assert.equal(moveEdge(cuts, at, 'end', 99, clip).end, cuts[2].start);
  assert.equal(moveEdge(cuts, at, 'start', -5, clip).start, cuts[0].end);
  near(moveEdge(cuts, at, 'start', 99, clip).start, cuts[1].end - 2 / 30);
  const edits = [moveEdge(cuts, at, 'start', 2.5, clip)];
  for (const pause of [0.4, 5]) {
    const after = buildCuts(findSilences(db, -40, pause), edits, clip);
    assert.equal(after.filter((c) => c.moved && c.start === 2.5).length, 1);
    after.slice(1).forEach((c, i) => assert.ok(c.start >= after[i].end - 1e-9));
  }
});

test('all quiet leaves nothing, no cuts leaves everything', () => {
  assert.deepEqual(keptSegments(buildCuts(findSilences(track([5, -70]), -40, 0.4), [], { ...clip, duration: 5 }), 5, 30), []);
  assert.equal(lengthOf([]), 0);
  near(lengthOf(keptSegments([], 13, 30)), 13);
});

test('frame rates: steady, NTSC, out of order, wobbly phone, slow motion', () => {
  const at = (fps, n = 200) => Array.from({ length: n }, (_, i) => i / fps);
  assert.deepEqual(pickRate(at(30)), { num: 30, den: 1, varies: false });
  assert.deepEqual(pickRate(at(30000 / 1001).reverse()), { num: 30000, den: 1001, varies: false });
  assert.deepEqual(pickRate(at(24000 / 1001).map((t) => Math.round(t * 600) / 600)).num, 24000);
  let t = 0;
  const phone = pickRate(Array.from({ length: 300 }, (_, i) => (t += i % 9 === 0 ? 1 / 15 : 1 / 30)));
  assert.equal(phone.num, 30); assert.equal(phone.varies, true);
  assert.equal(pickRate(at(240)).num, 60);
  assert.equal(pickRate([0]).num, 30);
});

test('cut lists agree with the segments', () => {
  const segs = keptSegments(standard(), 13, 30), info = { name: 'a & b.mp4', num: 30, den: 1, width: 1920, height: 1080, duration: 13, rate: 48000, channels: 2 };
  const edl = toEdl(segs, info);
  assert.match(edl, /002 {2}AX {7}B {5}C {8}00:00:04:27 00:00:06:18 01:00:02:06 01:00:03:27/);
  const x = toFcpxml(segs, info);
  assert.match(x, /offset="66\/30s" start="147\/30s" duration="51\/30s"/);
  assert.ok(x.includes('a &#38; b.mp4') && !x.includes('a & b'));
});
