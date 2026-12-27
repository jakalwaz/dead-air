# Dead air

![Dead air](preview.jpg)

Cuts the pauses out of a video, in the browser. Drop in a clip and the quiet stretches fall out of the timeline. Play the tightened version, put back any pause you want, then save a finished video or a cut list for your editor. The file never leaves your device.

## Run it

```
npm install
npm run build
npm test
```

Then open `site/index.html` from any static server, for example `npx esbuild --servedir=site`. The `site/` folder is self-contained and uses relative paths, so it can be copied into another site as it is.

## Using it

- Click a hanging piece to put it back, and click again to cut it. Drag its white edges to trim it.
- With a pause focused, the left and right arrows move its start, and shift with the arrows moves its end.
- Space plays and pauses. Arrows step a frame, shift and arrows a second. Ctrl+Z undoes. Ctrl and the wheel zooms.
- The first slider's starting point is worked out from each clip's room noise and speech.

## How it works

- `src/cuts.js`: finding silence, building cuts, time mapping. Pure functions, tested.
- `src/lists.js`: EDL and FCPXML. Pure, tested.
- `src/media.js`: reading, joining, writing, with [Mediabunny](https://mediabunny.dev) and WebCodecs.
- `src/player.js`: playback. It uses the same joined sound as the export, so you hear what gets saved.
- `src/timeline.js`, `src/main.js`: the strip and the page. `src/example.js`: the built-in clip, drawn and voiced in code.

Cuts land on frame boundaries, sound is cut to the sample with an 8 ms fade either side of each join, and uneven phone frame rates come out steady.

## Limits

- It judges loudness, not speech. Music or loud background noise hides pauses, and a very quiet word can be cut. Raise the breathing room or put the piece back.
- Saving re-encodes the video: H.264 and AAC in MP4 where the browser can, otherwise MP4 with Opus or WebM. HDR comes out as ordinary colour, 5.1 sound as stereo, and more than 60 frames a second as 60.
- HEVC clips from iPhones open only where the browser and computer can decode HEVC. Otherwise you can still save a cut list.
- Files expected to be over about 250 MB are written straight to disk in Chrome and Edge. Other browsers build them in memory.
- Cut lists assume the clip's timecode starts at zero. The EDL and FCPXML were read back with OpenTimelineIO, not opened in an editing app.
