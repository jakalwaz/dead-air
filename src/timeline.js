// The strip: film on top, tape below. Cut pieces hang out of it.
import { STEP } from './cuts.js';

const RANGE = 66; // dB from the middle of the tape to its edge
const MAX_ZOOM = 240; // pixels per second
const height = (db) => Math.max(0, Math.min(1, (db + RANGE) / RANGE)) ** 1.8; // loud parts stand out, the quiet line stays readable
const calm = matchMedia('(prefers-reduced-motion: reduce)');
export const clock = (t, tenths = false) => {
  const v = tenths ? Math.round(t * 10) / 10 : Math.round(t), m = Math.floor(v / 60), h = Math.floor(m / 60);
  const s = tenths ? (v % 60).toFixed(1).padStart(4, '0') : String(v % 60).padStart(2, '0');
  return h ? `${h}:${String(m % 60).padStart(2, '0')}:${s}` : `${m}:${s}`;
};

export function createTimeline({ scroller, canvas, pins, head }, { onToggle, onEdge, onEdgeDone, onSeek, onPick }) {
  const ctx = canvas.getContext('2d'), sizer = pins.parentElement;
  let clip = null, cuts = [], threshold = -40, zoom = 1, position = 0, thumbs = [], width = 0, size = null, queued = false;
  const drop = new Map(); // cut id to how far it has fallen, 0 to 1

  const fit = () => width / clip.duration;
  const lowest = () => Math.min(MAX_ZOOM, fit());

  function measureBox() {
    width = scroller.clientWidth;
    const css = getComputedStyle(scroller), px = (name) => parseFloat(css.getPropertyValue(name));
    size = { ruler: px('--ruler'), film: px('--film'), tape: px('--tape'), drop: px('--drop') };
    const dpr = Math.min(3, devicePixelRatio || 1), h = scroller.clientHeight;
    canvas.width = width * dpr; canvas.height = h * dpr; canvas.style.width = `${width}px`; canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function setZoom(next, anchor = width / 2) {
    if (!clip) return;
    const t = (scroller.scrollLeft + anchor) / zoom;
    zoom = Math.max(lowest(), Math.min(MAX_ZOOM, next));
    sizer.style.width = `${clip.duration * zoom}px`;
    scroller.scrollLeft = t * zoom - anchor;
    place(); redraw();
  }

  function place() {
    const live = new Map([...pins.children].map((el) => [el.dataset.at, el]));
    cuts.forEach((c, i) => {
      const id = String(c.at);
      let el = live.get(id);
      if (!el) {
        el = document.createElement('button');
        el.type = 'button'; el.className = 'cut'; el.dataset.at = id;
        for (const edge of ['start', 'end']) { const g = document.createElement('span'); g.className = `grip ${edge}`; g.dataset.edge = edge; el.append(g); }
      }
      live.delete(id);
      el.style.left = `${c.start * zoom}px`; el.style.width = `${(c.end - c.start) * zoom}px`;
      el.setAttribute('aria-pressed', String(!c.keep));
      el.setAttribute('aria-label', `Pause at ${clock(c.start, true)}, ${(c.end - c.start).toFixed(1)} seconds, ${c.keep ? 'kept' : 'cut'}`);
      if (pins.children[i] !== el) pins.insertBefore(el, pins.children[i] ?? null);
    });
    for (const el of live.values()) el.remove();
    head.style.transform = `translateX(${position * zoom}px)`;
  }

  function redraw() { if (!queued) { queued = true; requestAnimationFrame(frame); } }

  function frame() {
    queued = false;
    if (!clip || !size) return;
    let moving = false;
    for (const c of cuts) {
      const goal = c.keep ? 0 : 1, now = drop.get(c.at) ?? 0;
      const next = calm.matches || Math.abs(goal - now) < 0.004 ? goal : now + (goal - now) * 0.2;
      if (next !== goal) moving = true;
      drop.set(c.at, next);
    }
    paint();
    if (moving) redraw();
  }

  function paint() {
    const left = scroller.scrollLeft;
    ctx.clearRect(0, 0, width, canvas.height);
    ruler(left);
    let at = 0;
    const visible = (a, b) => b * zoom > left - 20 && a * zoom < left + width + 20;
    for (const c of cuts) {
      if (visible(at, c.start) && c.start > at) piece(at, c.start, 0, left);
      if (visible(c.start, c.end)) piece(c.start, c.end, drop.get(c.at) ?? 0, left, c.keep);
      at = c.end;
    }
    if (visible(at, clip.duration)) piece(at, clip.duration, 0, left);
  }

  function ruler(left) {
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600].find((s) => s * zoom > 62) ?? 3600;
    ctx.fillStyle = '#3a1a14'; ctx.font = '500 12px "Archivo Variable", sans-serif'; ctx.textAlign = 'left';
    for (let t = Math.floor(left / zoom / step) * step; t * zoom < left + width; t += step) {
      const x = t * zoom - left;
      ctx.fillRect(Math.round(x), size.ruler - 7, 1, 7);
      if (x < width - 34) ctx.fillText(clock(t, step < 1), x + 5, size.ruler - 5);
    }
  }

  function piece(a, b, fallen, left, kept = false) {
    const y = size.ruler + fallen * size.drop, x0 = a * zoom - left, x1 = b * zoom - left;
    const slant = Math.min(6, (x1 - x0) / 4), film = size.film, tape = size.tape, from = Math.max(-10, x0), to = Math.min(width + 10, x1);
    ctx.save();
    ctx.globalAlpha = 1 - fallen * 0.42;
    if (x1 - x0 < 6) { // zoomed far out: just blocks and the loudest reading
      const r = height(clip.db.subarray(Math.floor(a / STEP), Math.ceil(b / STEP)).reduce((m, v) => Math.max(m, v), -200)) * (tape / 2 - 4), w = Math.max(1, x1 - x0);
      ctx.fillStyle = '#3a1a14'; ctx.fillRect(x0, y, w, film);
      ctx.fillStyle = '#6b3021'; ctx.fillRect(x0, y + film + 5, w, tape);
      ctx.fillStyle = '#ffd2b0'; ctx.fillRect(x0, y + film + 5 + tape / 2 - r, w * 0.7, r * 2);
      ctx.restore();
      return;
    }
    // film
    ctx.save();
    ctx.beginPath(); ctx.rect(x0 + 0.5, y, Math.max(1, x1 - x0 - 1), film); ctx.clip();
    ctx.fillStyle = '#3a1a14'; ctx.fillRect(from, y, to - from, film);
    const inner = film - 14, wide = inner * clip.width / clip.height;
    if (thumbs.length) for (let i = Math.floor((from + left) / wide); i * wide - left < to; i++) {
      const t = (i + 0.5) * wide / zoom, k = Math.min(thumbs.length - 1, Math.max(0, Math.round(t / clip.duration * thumbs.length - 0.5)));
      ctx.drawImage(thumbs[k], i * wide - left, y + 7, wide - 1, inner);
    }
    ctx.fillStyle = '#a9c9da'; // sprocket holes
    for (let i = Math.floor((from + left) / 11); i * 11 - left < to; i++) { ctx.fillRect(i * 11 - left + 3, y + 2, 5, 3); ctx.fillRect(i * 11 - left + 3, y + film - 5, 5, 3); }
    ctx.restore();
    // tape, with the razor's slant at each end
    const top = y + film + 5, mid = top + tape / 2, half = tape / 2 - 4;
    ctx.beginPath(); ctx.moveTo(x0 + slant, top); ctx.lineTo(x1 + slant - 1, top); ctx.lineTo(x1 - slant - 1, top + tape); ctx.lineTo(x0 - slant, top + tape); ctx.closePath();
    ctx.fillStyle = '#6b3021'; ctx.fill(); ctx.clip();
    const quiet = height(threshold) * half;
    ctx.fillStyle = '#58251a'; ctx.fillRect(from, mid - quiet, to - from, quiet * 2);
    // ponytail: scans every reading in view on each repaint, fine to a few hours; keep a coarser copy if longer files feel slow
    const per = 1 / zoom / STEP, db = clip.db;
    for (const loud of [false, true]) {
      ctx.fillStyle = loud ? '#ffd2b0' : '#a8654d';
      for (let x = Math.floor(from); x < to; x += 3) {
        const i = Math.floor((x + left) * per);
        let peak = -200;
        for (let k = Math.max(0, i), e = Math.min(db.length, Math.max(i + 1, Math.floor((x + left + 3) * per))); k < e; k++) if (db[k] > peak) peak = db[k];
        if ((peak >= threshold) !== loud) continue;
        const r = Math.max(0.5, height(peak) * half);
        ctx.fillRect(x, mid - r, 2, r * 2);
      }
    }
    ctx.restore();
    if (kept) { ctx.fillStyle = '#fff'; for (const x of [x0, x1]) ctx.fillRect(x - 1.5, y, 3, film + 5 + tape); }
  }

  const timeAt = (e) => (e.clientX - sizer.getBoundingClientRect().left) / zoom;
  let drag = null;
  sizer.addEventListener('pointerdown', (e) => {
    if (e.button || !clip) return;
    const grip = e.target.closest('.grip'), cut = e.target.closest('.cut');
    if (grip) {
      drag = { at: Number(cut.dataset.at), edge: grip.dataset.edge, moved: false };
      grip.setPointerCapture(e.pointerId); cut.focus({ preventScroll: true });
    } else if (!cut) {
      onSeek(Math.max(0, Math.min(clip.duration, timeAt(e))));
      if (e.pointerType === 'mouse') { drag = { seek: true }; sizer.setPointerCapture(e.pointerId); }
    }
  });
  sizer.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const t = Math.max(0, Math.min(clip.duration, timeAt(e)));
    if (drag.seek) onSeek(t); else { drag.moved = true; onEdge(drag.at, drag.edge, t); }
  });
  const release = () => { if (drag && !drag.seek && drag.moved) onEdgeDone(); drag = null; };
  sizer.addEventListener('pointerup', release);
  sizer.addEventListener('pointercancel', release);
  pins.addEventListener('click', (e) => { const cut = e.target.closest('.cut'); if (cut && !e.target.closest('.grip')) onToggle(Number(cut.dataset.at)); });
  pins.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key], cut = e.target.closest('.cut');
    if (!step || !cut) return;
    e.preventDefault(); e.stopPropagation();
    const at = Number(cut.dataset.at), c = cuts.find((x) => x.at === at), edge = e.shiftKey ? 'end' : 'start';
    onEdge(at, edge, c[edge] + step / clip.fps); onEdgeDone();
  });
  pins.addEventListener('focusin', (e) => onPick(Number(e.target.closest('.cut').dataset.at)));
  pins.addEventListener('focusout', () => onPick(null));
  scroller.addEventListener('scroll', redraw, { passive: true });
  scroller.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(zoom * Math.exp(-e.deltaY / 300), e.clientX - scroller.getBoundingClientRect().left); } }, { passive: false });
  new ResizeObserver(() => { const whole = clip && zoom <= lowest() * 1.001; measureBox(); if (clip) setZoom(whole ? 0 : zoom); }).observe(scroller);

  return {
    load(next) { clip = next; thumbs = []; drop.clear(); cuts = []; pins.replaceChildren(); measureBox(); setZoom(Math.max(fit(), width < 700 ? 34 : 18)); scroller.scrollLeft = 0; },
    setCuts(next, line) { cuts = next; threshold = line; place(); redraw(); },
    addThumb(canvas_) { thumbs.push(canvas_); redraw(); },
    setPosition(t, follow) {
      position = t; head.style.transform = `translateX(${t * zoom}px)`;
      const x = t * zoom - scroller.scrollLeft;
      if (follow && (x < 0 || x > width - 40)) scroller.scrollLeft = t * zoom - 60;
    },
    zoomBy(k) { const x = position * zoom - scroller.scrollLeft; setZoom(zoom * k, x > 0 && x < width ? x : width / 2); },
    redraw,
  };
}
