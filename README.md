# Optisense

Optisense is a local, post-match aim analyzer for Windows 10/11 x64. Import a finished gameplay recording, check where flicks landed, and compare sensitivity settings over repeated sessions.

**[Download the Windows app](https://github.com/michaelms0912/Optisense/raw/refs/tags/v0.1.0/downloads/Optisense.exe)** · [Release notes](https://github.com/michaelms0912/Optisense/releases/tag/v0.1.0) · [Checksums](downloads/SHA256SUMS.txt) · [Build from source](desktop/README.md)

This first release is experimental and unsigned. It requires a current Microsoft Edge installation. The Windows launcher opens the embedded dashboard in a separate Edge app window. The analysis pipeline has been tested with synthetic recordings. Real match accuracy, the native Windows launch, in-game FPS impact and Vanguard compatibility remain unverified.

![Session overview with illustrative demo data](docs/overview.png)

## First session

1. **Record with your usual screen recorder.** You can leave Optisense closed while playing. Capture the full, uncropped game view with a centered crosshair. Try a short practice range drill with stationary, clearly outlined targets first. H.264 MP4 is recommended. WebM, MKV and MOV depend on codec support.
2. **Open Optisense after playing.** Select **Analyze recording** and drop in the finished file. Set DPI, sensitivity, resolution, polling rate, mode and enemy outline color. Choose red, purple or yellow to match your game.
3. **Start analysis.** A local worker searches the recording automatically. Select a heatmap point or use **Replays** to inspect the first landing at 0.25×, 0.5× or normal speed. The ring marks the estimated head center at landing.
4. **Check your results.** Review several detections, including misses in both directions, before testing a suggestion. A bad outline match or camera cut can look like a flick. Delete unreliable sessions in **History**. Reimport with corrected settings if needed.
5. **Compare settings.** In **Optimizer**, try the suggested value manually. Alternate settings on the same drill, recording at least two runs of 20 or more flicks per setting. Keep target distance, weapon, movement and recording quality consistent. The app never adjusts your game settings.

The opening dashboard uses illustrative sessions until your first successful import. Demo data stays separate from real results. For a quick check, import [the synthetic test recording](https://github.com/michaelms0912/Optisense/raw/refs/tags/v0.1.0/downloads/range-test.mp4) with red outlines. Expect two overflicks, two underflicks and two accurate landings. Delete that session afterward to keep it out of your stats.

## Keeping CPU usage low

| Mode | Visual analysis | Behavior |
| --- | --- | --- |
| Eco (default) | Up to 20 frames/s | Paces work around playback speed with extra idle time. Automatically pauses when the window reports it is hidden. |
| Balanced | Up to 30 frames/s | Scans faster, with less sampling loss on quick flicks. |
| Full | Every decoded frame | Best temporal resolution and highest processing workload. |

Optisense uses one analysis worker and a 640-pixel-wide frame buffer. It releases the worker when the job ends or you cancel. Video codecs can still decode intervening frames and use additional CPU threads or GPU resources. Eco does not impose a fixed CPU limit. Pause, cancel or close the app before playing again. Recording overhead depends on your recorder.

## Reading the results

- **Flicks and heatmap.** The detector follows upright colored outlines near the center of the screen. It estimates the head near the top of each outline, looks for a rapid approach and measures the first stop or reversal. Dots show crosshair offsets from the estimated head. The illustrated head is a visual reference. Accuracy counts near-center landings, not confirmed shots or kills.
- **Movement.** Smoothness measures path efficiency. Shakiness, tracking and corrections use up to 350 ms after landing. Head height error is the initial vertical offset as a fraction of screen height. Reaction time estimates the delay from first visibility to motion when both are observable. Left and right accuracy are reported separately.
- **Coaching.** A small local decision tree looks for associations between misses and movement features in earlier runs, then checks whether they recur in the current run. Rule-based tips cover sparse history, directional differences and possible fatigue. A late decline in both control and score can prompt a break.
- **Sensitivity.** Initial adjustments require at least 30 comparable flicks, evidence in both directions, and a clear imbalance. These exploratory changes are capped at 7.5%. Repeated tests can instead identify a stronger tested setting or range. Scores weight accuracy 50%, control 20%, speed 15% and timing consistency 15%. Only sessions with matching mode, DPI, resolution, polling rate, outline and quality are compared. Confidence summarizes available evidence. It is not a probability or a guarantee of improvement.

Enemy motion, recoil, HUD effects, contrast, compression and occlusion can mislead the detector. It cannot reliably distinguish mouse movement from a moving target or infer the instant you clicked. Use consistent drills to reduce those effects.

## Privacy and game boundaries

The dashboard has no upload, analytics, account or cloud inference service. It saves settings, filenames, a partial file fingerprint and derived events on this device. It does not store a second copy of the footage. Reselect the same recording for playback after closing the app. **History** deletes analysis only. [Desktop storage and removal](desktop/README.md) explains how to remove the entire local profile. Edge itself is subject to your system and browser policies.

Optisense does not hook the game, inspect its memory, inject code, control the mouse, draw a game overlay or give live advice. It is an independent project. Riot approval is unverified. Check the [current Riot developer policies](https://developer.riotgames.com/docs/valorant) before use.

## Development

Use Node.js 24 and npm. From the repository root, run `npm ci`, then `npm run dev` to start the Vite dashboard. Analysis requires WebCodecs in a secure context such as localhost.

```sh
npm test
npm run build
npm run test:browser
```

The browser test needs Python 3, FFmpeg with libx264 and a Chromium build with H.264 support. Set `CHROMIUM_PATH` if Chromium is outside `/usr/bin/chromium`. The test generates a 720p60 clip, serves the production file on a temporary loopback port and exercises the three analysis modes, replay, storage, deletion, error and pause paths. No real gameplay is included.

The build produces a self-contained `dist/index.html`. See [Windows build instructions](desktop/README.md) for packaging. Bundled library and font notices are in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) and in **Guide**.
