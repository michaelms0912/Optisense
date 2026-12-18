# Optisense

Review your aim after a Valorant session. Optisense reads a finished recording on your PC and marks where it thinks each target's head was. Check the replays before using the results to compare sensitivity settings.

**[Download Optisense for Windows](https://github.com/michaelms0912/Optisense/raw/refs/tags/v0.2.1/downloads/Optisense.exe)** · [Release notes](https://github.com/michaelms0912/Optisense/releases/tag/v0.2.1) · [SHA-256 checksums](downloads/SHA256SUMS.txt) · [Build from source](desktop/README.md)

The experimental Windows 10/11 x64 launcher is unsigned and needs a current installation of Microsoft Edge. It opens the dashboard in a dedicated app window. Windows may show a reputation warning. Native Windows launch, gameplay FPS impact and Vanguard compatibility remain unverified.

![A sample overflick in Replays. The estimated head is just left of the crosshair.](docs/replay.png)

## Check a replay

On first launch, select **Try a sample recording** to analyze the included practice clip. Its 36 scripted flicks stay separate from your history. You can also import your own video straight away.

Open **Replays** or select a point on the heatmap. The video starts paused at the estimated first stop or reversal. Play at 0.25×, 0.5× or normal speed. Step between detected frames or select **Landing** to return to the stop.

- A solid green ring marks a head position estimated from the outline in that frame. The white cross shows screen center.
- A dashed ring estimates a position between nearby samples. The ring disappears beyond the measured track or across a gap longer than 75 ms.
- Use **3× zoom** and toggle **Show markers** to compare the estimate with the recording.
- If the ring follows the wrong object or misses the head, choose **Exclude flick**. Results update immediately. The replay stays available if you want to restore it.

You can exclude or restore flicks even after a restart without reattaching the file. The recording is only needed for playback and rescanning.

## Correct a saved session

In **History**, choose **Edit** next to the recording. You can fix sensitivity, DPI, resolution, polling rate, mode or review status without the video. Saving updates the optimizer groups and keeps the original date, detections and exclusions. Your defaults for new recordings stay the same. Selecting the same recording for import also offers a shortcut to the editor.

Changing the enemy outline or analysis quality requires the original recording. You can also choose **Run analysis again** with the same settings. A successful scan replaces the previous detections and clears exclusions. Cancelling, selecting a different video or getting no detections leaves the previous analysis intact.

Version 0.1 saved only the landing position. Through version 0.2.0, the app also omitted the original start timestamp from saved sessions. Run analysis again for a full track or to correct an older replay that shows the wrong frame after a trim or remux.

## Analyze a session

1. Record with your usual screen recorder. Leave Optisense closed while playing. Capture the full game view with a centered crosshair. Try a short range drill with stationary targets first. Use H.264 MP4 at 30 fps or higher. WebM, MKV and MOV support depends on installed codecs.
2. After playing, open the recording in Optisense. Enter the DPI, sensitivity, resolution and mouse polling rate you used. Match the game mode and enemy outline color. For streamer footage or edited highlights, select **Review only** to keep the session out of your optimizer.
3. Start analysis. Check several detections, including misses in both directions. Camera cuts, weapons and overlays can look like targets. Small or partly hidden enemies may go undetected. [See the validation notes](docs/validation.md) for examples and test coverage.
4. Test any suggested change manually. Alternate settings on the same drill. Aim for two or more runs of at least 20 flicks each per setting. Keep weapon, movement, recording quality and target distance consistent. Optisense never changes your game settings.

![The overview after analyzing the included practice recording](docs/overview.png)

## CPU use

| Mode | Visual analysis | Behavior |
| --- | --- | --- |
| Eco (default) | Up to 20 frames/s | Paces work around playback speed with extra idle time. Pauses when the window reports it is hidden. |
| Balanced | Up to 30 frames/s | Scans faster and samples more of a quick flick. |
| Full | Every decoded frame | Gives the best time resolution with the highest workload. |

One worker analyzes 640-pixel-wide frames and exits when the job ends or you cancel. Video codecs may still decode intervening frames and use additional CPU threads or GPU resources. Eco has no fixed CPU cap. Pause, cancel or close the app before playing again. Recording overhead depends on your recorder.

## Reading the results

The detector estimates the head near the top of an upright colored outline. Heatmap dots show the offset from that estimate to screen center at landing. An accurate flick lands near the estimated center. The app cannot see your clicks or confirm hits. Enemy movement, recoil, compression and occlusion can all affect measurements.

Smoothness measures path efficiency. Shakiness, tracking and corrections use up to 350 ms after landing. Height error measures the initial vertical gap as a fraction of screen height. Reaction time estimates the delay from first visibility to movement when both are observable. Accuracy is also broken down by direction.

A local decision tree looks for links between misses and movement in earlier runs, then checks whether the same pattern recurs. Additional coaching rules cover limited history, directional differences and possible fatigue. A late drop in both score and control can prompt a break.

Initial sensitivity adjustments require at least 30 comparable flicks, evidence in both directions and a clear imbalance. Changes are capped at 7.5% for these exploratory tests. Repeated trials can identify a better tested setting or range. The score weights accuracy at 50%, control at 20%, speed at 15% and timing consistency at 15%. Mode, DPI, resolution, polling rate, outline color and analysis quality must match. Confidence reflects available evidence. It cannot predict your chance of improving.

## Privacy and game boundaries

The dashboard processes video locally without uploads or analytics. It saves settings, filenames, a partial file fingerprint and derived events on this device. It keeps no extra copy of imported footage. Reselect the original recording to replay after restarting. Deleting a session removes its analysis and leaves the recording alone. See [desktop storage and removal](desktop/README.md) for the local profile location. Edge's own policies and services still apply.

Optisense provides post-match review only. It has no game hooks, memory access, code injection, mouse control or live game overlay. This independent project has no confirmed Riot approval. Check the [current Riot developer policies](https://developer.riotgames.com/docs/valorant) before use.

## Development

Use Node.js 24 and npm. From the repository root, run `npm ci`, then `npm run dev` to start Vite. Analysis requires WebCodecs in a secure context such as localhost.

```sh
npm test
npm run build
npm run test:browser
```

The browser test uses Python 3, FFmpeg with libx264 and Chromium with H.264 support. Set `CHROMIUM_PATH` if Chromium is outside `/usr/bin/chromium`. It generates a 720p60 clip and serves the production file on a temporary loopback port. The bundled practice video is synthetic. You can regenerate it with Pillow and `python3 tests/sample.py src/sample.mp4`.

The build produces a self-contained `dist/index.html`. See [Windows build instructions](desktop/README.md) for packaging. Bundled library and font notices are in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) and in **Guide**.
