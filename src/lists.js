// Cut lists for other editors: CMX 3600 EDL and FCPXML 1.9.
const pad = (n, w = 2) => String(n).padStart(w, '0');

function timecode(frames, base) {
  const s = Math.floor(frames / base);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, frames % base].map((n) => pad(n)).join(':');
}

const oneLine = (s) => s.replace(/[\r\n]+/g, ' ');

export function toEdl(segs, { name, num, den }) {
  const fps = num / den, base = Math.round(fps), hour = 3600 * base;
  const f = (t) => Math.round(t * fps);
  const events = segs.map((s, i) => {
    const rec = hour + f(s.out);
    const tc = [f(s.start), f(s.end), rec, rec + f(s.end) - f(s.start)].map((x) => timecode(x, base)).join(' ');
    return `${pad(i + 1, 3)}  AX       B     C        ${tc}\n* FROM CLIP NAME: ${oneLine(name)}\n`;
  });
  return `TITLE: ${oneLine(name)} tightened\nFCM: NON-DROP FRAME\n\n${events.join('\n')}`;
}

const xml = (s) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function toFcpxml(segs, { name, num, den, width, height, duration, rate, channels }) {
  const f = (t) => Math.round((t * num) / den);
  const time = (frames) => (frames ? `${frames * den}/${num}s` : '0s');
  const total = segs.reduce((sum, s) => sum + f(s.end) - f(s.start), 0);
  const clips = segs.map((s) => `            <asset-clip ref="r2" name="${xml(name)}" offset="${time(f(s.out))}" start="${time(f(s.start))}" duration="${time(f(s.end) - f(s.start))}" format="r1" tcFormat="NDF"/>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.9">
  <resources>
    <format id="r1" frameDuration="${den}/${num}s" width="${width}" height="${height}"/>
    <asset id="r2" name="${xml(name)}" start="0s" duration="${time(f(duration))}" hasVideo="1" format="r1" hasAudio="1" audioSources="1" audioChannels="${channels}" audioRate="${rate}">
      <media-rep kind="original-media" src="./${xml(encodeURIComponent(name))}"/>
    </asset>
  </resources>
  <library>
    <event name="Dead air">
      <project name="${xml(name)} tightened">
        <sequence format="r1" duration="${time(total)}" tcStart="0s" tcFormat="NDF">
          <spine>
${clips.join('\n')}
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>
`;
}
