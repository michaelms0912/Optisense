# How the detector was checked

Use a continuous recording from your own point of view when comparing sensitivities. Capture at 30 fps or higher. Keep spectator mode, edited highlights and other players' clips in **Review only**. A broadcast may show a hidden opponent through a wall, and a moving opponent can look like a mouse movement.

## Player and ability checks

The detector finds outlines at a working width of 640 pixels. It connects broken edges around strong color matches, rejects filled silhouettes and vertically symmetric shapes, and checks a 32 × 40 pixel crop of each remaining candidate. A small linear classifier uses edge directions, outline strength and changes in outline strength. The preview and recording analysis use the same filter. No reference footage is loaded during a scan.

The classifier was fitted using 335 labeled gameplay stills, one frame from each of 120 ability demos, extra crops of difficult effects and objects, and generated shapes. An exclusion rectangle keeps visible players out of the negative examples in 38 demo frames. This covers four equipped abilities per agent across the 30 agents in the [reference list](../tools/detector/abilities.tsv). Alternate modes, every viewing angle and future updates are outside that coverage.

The comparison below uses the same decoded images before and after the change. The original detector is from [7e7b7df](https://github.com/michaelms0912/Optisense/tree/7e7b7df).

| Measured on still frames | Before | After |
| --- | ---: | ---: |
| Rings outside marked player areas on the 120 calibration frames, all outline colors | 58 | 0 |
| Centers within the hand-marked radius plus one pixel, 68 red heads | 9 | 34 |
| Extra rings in those red frames | 32 | 7 |
| Centers inside the labeled head box, 10 yellow heads | 0 | 9 |
| Extra rings in those yellow frames | 13 | 0 |

The demo frames were used during fitting. The player checks used different images from the fitting set, and informed detector tuning. Neither result predicts accuracy on a new match. The red test uses hand estimates on selected, large enough targets. It misses half of those heads. No equivalent labeled purple-head test is available. Camera cuts, through-wall reveals and player-shaped decoys such as Yoru’s Fakeout can still fool the detector. Use **Exclude flick** or **Add a missed flick** in Replays before comparing settings.

### Reproducing the image checks

These developer tools are optional. The first command downloads roughly 600 MB of public material into a separate cache. Use Python 3 with Pillow, NumPy and scikit-learn, FFmpeg, and the project’s Node dependencies. The commands run from the project root.

```sh
python3 tools/detector/prepare.py ../optisense-frames
node --import tsx tools/detector/check.mjs ../optisense-frames
node --import tsx tools/detector/sweep.mjs ../optisense-frames
```

The motion check sampled 26,459 frames from the 120 demos at 20 fps. It scored zero flicks across red, yellow and purple outlines. The demos include actual players and have no ground truth for flicks, so this check cannot measure missed flicks. To compare a previous detector, pass a path to its standalone `vision.ts` as the second argument to `check.mjs`.

To refit the model, run `node --import tsx tools/detector/features.mjs ../optisense-frames` and then `python3 tools/detector/fit.py ../optisense-frames`. This replaces `src/personWeights.ts`. Recheck the measurements and replay fixtures before using new weights. The app ships only the fitted weights.

### Reference sources

- [Valorant Agent Guide](https://github.com/bibekgiri4208/Valorant-Agent-Guide-App/tree/f7b7ae84a824f0a5ea8ad9e56353a666a1461c8e/assets/abilities) supplied 116 gameplay demonstrations. [Valorstrike](https://github.com/B-Eddie/valorstrike/tree/82ed61633bb1be4af1a455a7f6c1d7085fa48c92/assets/preview/hush) supplied the four Hush demos. The [additional crop list](../tools/detector/clutter.tsv) identifies selected effects, reveals, weapon parts and scenery.
- [Valorant v6, fps on Roboflow](https://universe.roboflow.com/fps/valorant-gygiq) via [valorant-highlight-agent](https://github.com/yashmartand717/valorant-highlight-agent/tree/d2e9fd17950596aa2d12be96d49e29e59f449050/datasets), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Square images were resized to 360 × 360 and centered. We reserved the first 140 frames after a seeded shuffle and marked [68 head positions](../tools/detector/heads.tsv) in that group. The rest supplied player and background crops.
- [Detect Heads, aimanalyzer on Roboflow](https://universe.roboflow.com/aimanalyzer/detect-heads) via [aim-analizer](https://github.com/alyson-monteiro/aim-analizer/tree/1c2ea60890b4b61c7128369e38f1a471f1d627e5/roboflow), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The ten [evaluation boxes](../tools/detector/yellow.tsv) and images were scaled to 640 × 360.

## Earlier public footage checks

Direct YouTube playback was unavailable during this review. These checks used publicly shared extracts. No third-party footage is bundled. No model was trained on streamers, and their settings were never used as optimizer targets.

| Source | What was available | What the review showed |
| --- | --- | --- |
| [TenZ, WASHED GAMER PLAYS APAC RANKED](https://www.youtube.com/watch?v=_yPrykaB2nE) · [source frames](https://github.com/TranHuuPhucAn/WouldYouPeek/tree/a65494376f57720ae4e9dfce482722b9a97736bb/artifacts/vod-review) | Seven stills at 28:33–28:35, 31:29, 31:36, 31:53 and 32:00 | Warm scenery, hands and a red weapon can look like an enemy outline. The remaining candidate at 32:00 appears to be on the weapon. Stills cannot establish flick timing. |
| [NRG vs FNATIC, Champions 2025](https://youtu.be/WPm6FMkZ3Qo) · [Corrode excerpt](https://github.com/SphinxNumberNine/valoscribe/tree/0a4cd1d55cb1df524fe587f39446daa81fdd4e86/tests/fixtures/pipeline) | Two minutes at 4 fps | Spectator silhouettes and facecams can trigger detections. The 250 ms frame interval exceeds the 120 ms tracking window. The app reports the timing problem and saves no session. |
| [First-person clip](https://github.com/RalphClado/RalphClado.github.io/blob/2d61881ade54274968548d9274ea8f19df49abbd/sovaepic.mp4) | Six seconds at 30 fps | A red weapon, a nearby teammate and smoke obscure the action. The app found no qualifying red-outline flicks. |
| [In-game replay](https://github.com/sleepy233/val-/blob/a4f8127ec9114fbbbd5bd5874acdb0b372c221ae/Clean_2k_2025-09-21.mp4) | 7.67 seconds at 60 fps | Before the size and fill checks, the tracker followed a silhouette behind a wall and tiny distant markers. The revised detector scored no flicks on this clip. Effects after a kill can obscure a real head. |

## Earlier red detector checks

Raising the red threshold everywhere broke a single weapon skin into several small shapes. Instead, the detector keeps weak edges connected while requiring at least two distinctly red cells in a component. It rejects large filled silhouettes when at least a quarter of the cells are surrounded by solid red. For all colors, it skips targets with an estimated head diameter under two analysis grid cells. That last check can miss distant enemies.

The table counts **red outline candidates across all frames** before tracking or scoring. One target visible for ten frames can count ten times. The same inputs went through [version 0.1](https://github.com/michaelms0912/Optisense/blob/v0.1.0/src/vision.ts), the previous detector at [7e7b7df](https://github.com/michaelms0912/Optisense/blob/7e7b7df/src/vision.ts) and the new player filter. The stills were cropped to the player with FFmpeg's `crop=864:486:16:66`. All three sources were scaled to 640 × 360 and decoded as RGBA. These counts use the outline stage directly so they also cover the broadcast rejected by the app.

| Input | Frames | v0.1 | Previous | With player filter |
| --- | ---: | ---: | ---: | ---: |
| TenZ stills | 7 | 9 | 1 | 0 |
| Corrode broadcast | 480 | 1,321 | 205 | 21 |
| In-game replay | 460 | 3,039 | 696 | 123 |

Fewer candidates can mean fewer distractions or missed enemies. These examples helped tune the filters and have no independent head-position labels. They cannot measure real-match accuracy or show that a sensitivity change will help. The optimizer needs repeated, comparable runs from the same player.

## Repeatable checks

Run the commands in [Development](../README.md#development) from the repository root. It also lists the dependencies.

- The unit tests cover motion, color, false targets, timing gaps, bounded traces and optimizer decisions. They include a filled silhouette and a thin outline following identical paths.
- The included 30 fps practice video has 36 scripted flicks. The browser test compares their outcomes in sequence.
- The [720p60 fixture](../downloads/range-test.mp4) has two overflicks, two underflicks and two accurate landings. The browser test verifies each rendered ring center within two pixels on the 640 × 360 analysis grid. It also checks a moving frame, zoom, playback, exclusions and persistence.
- The timing test remuxes the fixture with a 3.25-second start offset, reloads the saved session and reads pixels from the first and last landing frames. It checks that slow playback stays on the relative session timeline.
- History tests cover restoring flicks without a recording, editing settings, duplicate imports, failed writes and replacement scans. Tracker tests fill all eight slots and check that a new target can appear while an old outline drops out.
- Website tests check the preview ring and ignored areas, the import queue with a damaged file, keyboard shortcuts, moving and adding flicks by hand, backup and restore, CSV export, the progress chart, the guided test, phone-sized layouts and use without a connection.
- Account tests run against Firebase's local emulators. They cover sign-up, Google sign-in, password reset, changes from two devices, offline changes, sign-out, account deletion and the database rules. They do not prove that a real Firebase project is set up correctly.
- Browser checks run against the production files in Chromium or Chrome over loopback. The packaging script checks the Windows GUI header and compares the embedded dashboard byte for byte. Native Windows launch, real-game CPU impact and Vanguard compatibility still require separate testing.
