# How the detector was checked

Use a continuous recording from your own point of view when comparing sensitivities. Capture at 30 fps or higher. Keep spectator mode, edited highlights and other players' clips in **Review only**. A broadcast may show a hidden opponent through a wall, and a moving opponent can look like a mouse movement.

## Player and ability checks

The detector finds outlines at a working width of 640 pixels. It connects broken edges around strong color matches, rejects filled silhouettes and vertically symmetric shapes, and checks a 32 × 40 pixel crop of each remaining candidate. A small linear classifier uses edge directions, outline strength and changes in outline strength. The preview and recording analysis use the same filter. No reference footage is loaded during a scan.

The classifier was fitted using 335 labeled gameplay stills, one frame from each of 120 ability demos, extra crops of difficult effects and objects, and generated shapes. An exclusion rectangle keeps visible players out of the negative examples in 38 demo frames. This covers four equipped abilities per agent across the 30 agents in the [reference list](../tools/detector/abilities.tsv). Alternate modes, every viewing angle and future updates are outside that coverage.

### Detector design

For red outlines, a second model checks a neighborhood around strong color matches at several scales. It uses boosted decision trees to narrow the search to at most 48 windows. A small neural network ranks those windows using local brightness, color and edge measurements. The detector combines neighboring estimates, checks for a plausible body and merges the results with the contour detector. A strong head estimate can recover a broken outline. The second model uses [218 annotated training heads](../tools/detector/train-heads.tsv) from 214 frames, along with shifted examples, backgrounds and hard negatives found in the training images and ability demos. All fitting is offline.

A per-recording exposure estimate adjusts the color thresholds in shadows or after repeated weak outlines. Large flashes and abrupt drops in contrast interrupt tracking. Checks for narrow posts, stacked panels and changes in the torso over several observations help reject scenery. The tracker estimates how much of a target's movement is consistent with the background on either side. If the background is visible but explains little of the approach, the tracker can reject it as a flick.

The yellow detector can join a faded crown to visible shoulders. A shape with a thin post between a wide top and base is unlikely to be a person. A final check keeps ring centers out of ignored regions. The tracker checks speed over multiple frames and looks for background motion across short gaps in a track. Moving targets on a stationary background and slow camera glides can otherwise look like flicks.

The historical table compares [f04115d](https://github.com/michaelms0912/Optisense/tree/f04115d) with the detector before the new motion and distant-target checks on the same inputs. A misplaced ring counts as an extra detection and a missed head.

| Check | Earlier baseline | Historical result |
| --- | ---: | ---: |
| Rings outside marked player areas in 120 calibration frames, all outline colors | 0 | 0 |
| Red centers within the marked radius plus one pixel | 52/68 | 66/68 |
| Extra red rings | 5 | 1 |
| Yellow centers inside the marked box | 9/10 | 10/10 |
| Extra yellow rings | 0 | 0 |
| Scripted horizontal pans with matching landings | 51/68 | 66/68 |
| Scripted pans scored accurately | 45/68 | 66/68 |
| Unmatched flicks during those pans | 2 | 0 |
| Synthetic flicks with the correct outcome | 216/216 | 216/216 |
| Synthetic negative trials without a scored event | 168/216 | 216/216 |

In that earlier check, precision on the marked red heads was 66/67 (98.5%) and recall was 66/68 (97.1%). The motion fixture shifts each still by 96 pixels over 200 ms to bring the annotated head to the center. A match requires the correct direction, a landing within one frame of the stop and position within the annotated radius plus one pixel. The stricter scoring row also requires an included flick classified as accurate. Results matched at 20 and 30 fps. The synthetic trials cover three outline colors at 20, 30 and 60 fps, including diagonal motion, strafing, cuts, glides, sweeps, lamps and orbs.

The player checks above informed tuning. The ability calibration images also contributed to fitting. These results describe the fixtures. Scripted movements lack real mouse acceleration, motion blur and target animation. The only labeled match below has one flick. There is no equivalent purple head-position set here.

### Updated checks on red outlines and motion

The additional red pass looks for small, interrupted contours and checks nearby body crops. A compact white teammate marker can now disqualify a candidate. The motion checks look for a pan continuing past a duplicated frame, a turn at the crosshair and recoil returning to a previously held target. The background comparison now checks three-pixel steps, which can matter at high frame rates. One- and two-pixel changes still provide too little evidence for this test.

We used 300 additional frames from the FPS training split to calibrate these rules. Against 111 labeled enemies, matches rose from 73 to 80, including 20 of 30 small targets, up from 13. Extra rings fell from 15 to 8. Only 29 proposals remained for a possible new compact classifier. The additional fits did not justify changing the shipped model weights. These calibration results are separate from the evaluations below.

On the 68 hand-labeled red heads, both [b9c81f0](https://github.com/michaelms0912/Optisense/tree/b9c81f0) and this version matched 66 within tolerance. Extra rings **increased from two to three**. On the ten yellow images all ten matched with zero extra rings. Across 116 available ability frames and all three colors, no rings appeared outside the marked player regions. The pinned source for the other four Hush clips returned HTTP 404. The original training set included them, but we could not repeat those four checks.

### Distant yellow outlines

The detector checks bright yellow edges and a narrower range of hues separately. A compact outline takes priority so faint wall colors cannot pull the head toward a nearby object. A fallback uses faint connections to recover players in shadow or desaturated recordings. Small shapes have to pass a lower-body contrast check as well as the player filter. A bright impact flash can hide the head, so the detector skips those observations.

The [yellow stress check](../tools/detector/yellow.mjs) uses the same ten labeled images in each row. The changes simulate dim lighting and color loss. Each row had zero extra rings.

| Input | Ring centers in the head box |
| --- | ---: |
| Original | 10/10 |
| Brightness at 52% | 10/10 |
| Saturation at 50% | 9/10 |
| Brightness at 70% and saturation at 62% | 10/10 |
| Averaged color in 2 × 2 blocks | 10/10 |

These are tuning checks. Repeated versions of one image provide no independent evidence about accuracy in new matches. The earlier yellow-only motion sweep over the 120 ability demos produced zero scored flicks across 26,459 sampled frames. A zero count cannot establish that every ability was rejected on every frame.

### Intermittent detections

[Clutter tests](../tests/visionClutter.test.ts) cover stacked hollow signs, teammate badges that blink on alternating frames, and a distant yellow outline connected to a strip of flooring. When a teammate marker interrupts a track, the detector ends that track instead of bridging it. These fixtures check specific cases. Similar map textures, other players and decoys can still cause errors.

During a brief gap in a track, the analyzer checks each intervening scan for outline pixels near the last head and torso. After reacquisition it checks the head displacement and body appearance. The replay uses the result to decide whether to interpolate over the gap. The checks never create a new flick. In the included sample, the second and fifth shots of the longer spray fall in gaps during muzzle flashes. They keep dashed rings. The final three shots remain unmeasured. The [replay test](../tests/sample.mjs) checks the transition from a solid ring to a dashed one to a frame with no ring.

### Match recording and flick timing

Open **Tools → Detector benchmark** to run both recordings locally. The benchmark uses the included labels and starts with no personal corrections. It saves nothing to History. The JSON download includes the detector identifier. After a web build, `npm run test:benchmark` checks this flow in Chromium, including cancellation and a restart.

Run `node tools/detector/replay.mjs --details` to evaluate the included match clip. For another video, use `node tools/detector/replay.mjs recording.mp4 labels.json --details`. The [example annotations](../tools/detector/sample-labels.json) use zero-based decoded frame indices, with x, y and radius specified at a width of 640 pixels. Label every visible head on every selected frame, including overlapping targets. A frame without a head label is counted as empty. Flick labels also specify direction. A head needs a center within the marked radius plus one pixel on the same frame. A flick must match that location, its direction and the landing time within one frame. Low-confidence flicks held for review are reported separately.

The test samples every fifth frame of the 676-frame yellow-outline clip, including empty frames, and runs flick tracking on all frames. The new detector searches adjacent crop centers for small yellow shapes, uses the winning crop to place the marker and checks a narrow partial outline against the lower body. It also checks for isolated teammate markers, post-like silhouettes and motion inconsistent with a flick. This is a development check. The recording informed those changes and nearby frames are correlated.

| Measurement | Matched | Extra | Missed | Precision | Recall |
| --- | ---: | ---: | ---: | ---: | ---: |
| Head positions before the crop refinements | 14 | 6 | 10 | 70.0% | 58.3% |
| Head positions after the crop refinements | 20 | 3 | 4 | 87.0% | 83.3% |
| Head positions with compact outlines and the faded fallback | 24 | 1 | 0 | 96.0% | 100.0% |
| Included flicks after the changes | 1 | 0 | 0 | 100% | 100% |

The compact outlines brought two misplaced rings inside the tolerance (frames 350 and 655) and found the other two missed heads (360 and 365). The extra ring on frame 10 remains. The labels and matching tolerance are unchanged. The browser benchmark also classified all 36 scripted outcomes correctly, with no extra or missing flicks. Each trial has its own 35-frame time window so a missed trial cannot shift later results.

In a separate import check, the original MOV yielded three encounters and one left flick at all quality settings. The landing was at 10.267 seconds in Full and Balanced, and 10.300 seconds in Eco. Flick duration ranged from 133 to 200 ms with sampling quality. The table above uses the silent MP4 bundled with the website.

A single labeled flick cannot establish performance on new clips. The 36-flick practice drill tests scripted behavior. To check generalization, use separate, unedited recordings from additional players with varied outline colors and independent frame annotations. Keep the recordings local.

### Separate gameplay check

[120 further images](../tools/detector/holdout.txt) were selected from the validation split of the same public dataset. Their filenames are from an earlier time interval and the image hashes are distinct from the fitting and tuning images. They were kept out of model fitting. Every image has at least one enemy. The labels are whole-enemy boxes. The check matches one ring per box and one box per ring, so a ring on a torso can count as a match. It cannot measure precise head placement, flick quality or false alarms in empty rooms.

Each still starts with a fresh detector so the colors of one scene cannot affect the next. The red-outline results below include all labeled enemies.

| Measurement | b9c81f0 | Updated detector |
| --- | ---: | ---: |
| Precision | 85/90 (94.4%) | 87/92 (94.6%) |
| Recall | 85/125 (68.0%) | 87/125 (69.6%) |
| Missed enemies | 40 | 38 |
| Extra rings | 5 | 5 |
| Frames without extra or missing rings | 76/120 | 78/120 |
| Recall inside the original body filter’s size and position bounds | 70/85 | 70/85 |
| Recall outside those bounds | 15/40 | 17/40 |

### Time-separated validation

We reserved [another 300 stills](../tools/detector/unseen.txt) before evaluating the changes. Their filename timestamps are more than ten minutes from the original evaluation, fitting data and additional calibration window. A fixed manifest and digest verify the downloaded images and labels. None of the 300 image hashes matched any of the 975 available training and development images or the first 120 evaluation images. Each selected timestamp is over three seconds from the others. The source dataset is the same. These stills cannot establish results on independent players or matches.

| Measurement | b9c81f0 | Updated detector |
| --- | ---: | ---: |
| Precision | 132/138 (95.65%) | 138/144 (95.83%) |
| Recall | 132/192 (68.75%) | 138/192 (71.88%) |
| Missed enemies | 60 | 54 |
| Extra rings | 6 | 6 |
| Frames without extra or missing rings | 237/300 | 243/300 |
| Recall inside the original size and position bounds | 118/154 | 121/154 |
| Recall outside those bounds | 14/38 | 17/38 |
| Frames with a ring among frames with no labeled enemy | 1/114 | 1/114 |

The targets of 98% precision and 96% recall remain unmet. The 1/114 figure applies only to stills with no labeled enemy. It cannot estimate the rate of false flicks. A reliable flick classification rate needs more independently labeled match recordings. Check the marker in slow motion, especially for small or partly visible enemies. Camera cuts, through-wall reveals and player-shaped decoys such as Yoru’s Fakeout can still fool the detector.

### Review labels and confidence

High, medium and low are evidence bands based on the classifier margin, observations, gaps and scale changes. The displayed percentage combines the band with sampling density, continuity and head-size consistency during the approach. The scale is ordinal. It has no calibration against hit probability. Manual flicks and incomplete traces have no percentage. Low-confidence detections start excluded. On a later scan, one exact or two close rejected shapes can also flag a flick, unless a matching shape was labelled as an enemy. Matching considers up to 256 labelled shapes of the same outline color, starting with recently updated personal recordings. It skips sample and review-only sessions. Clear a flick label in Replays or a rejected track label in Detection audit to remove it from future matching. These are compact edge and color measurements. The local classifier weights stay fixed. Restore a flick or label it as an enemy to include it. Use **Add a missed flick** for missed detections.

### Reproducing the image checks

These developer tools are optional. The first command downloads roughly 600 MB of public material into a separate cache. Use Python 3 with Pillow, NumPy and scikit-learn, FFmpeg, and the project’s Node dependencies. The commands run from the project root.

```sh
python3 tools/detector/prepare.py ../optisense-frames --available
node --import tsx tools/detector/check.mjs ../optisense-frames --available
node --import tsx tools/detector/motion.mjs ../optisense-frames
node --import tsx tools/detector/yellow.mjs ../optisense-frames
node --import tsx tools/detector/contrast.mjs
node --import tsx tools/detector/cost.mjs ../optisense-frames --available
python3 tools/detector/holdout.py ../optisense-holdout
node --import tsx tools/detector/holdout.mjs ../optisense-holdout
python3 tools/detector/holdout.py ../optisense-unseen --unseen
node --import tsx tools/detector/holdout.mjs ../optisense-unseen --unseen
python3 tools/detector/prepare.py ../optisense-frames --compact
node --import tsx tools/detector/compact.mjs ../optisense-frames/compact
```

The `--available` option explicitly leaves out the four unavailable demos. With a complete cache, omit this option throughout. Only run `node --import tsx tools/detector/sweep.mjs ../optisense-frames` and the original model training steps with the complete data.

The earlier ability video sweep sampled 26,459 frames from the 120 demos at 20 fps. The only event across the three colors occurred 3.6 seconds into Chamber’s Headhunter demo. The proposed ring at (331, 176) overlaps the visible red enemy’s head. The demos include actual players and have no ground truth for flicks, so this check cannot measure missed flicks. To compare a previous detector, pass a path to its standalone `vision.ts` as the second argument to `check.mjs` or `motion.mjs`. Keep its local imports in the same directory.

The body filter weights are from the original fit in `c704605`. Candidate generation has changed since that fit. To refit with the current candidates, run `node --import tsx tools/detector/features.mjs ../optisense-frames` and then `python3 tools/detector/fit.py ../optisense-frames`. This replaces `src/personWeights.ts`. Recheck the measurements and replay fixtures before using new weights. The app ships only the fitted weights.

### Refitting the red head search

The commands below regenerate the two sets of head weights. The first fit proposes difficult background windows for the second fit. These commands overwrite the generated TypeScript files. Run them on a development checkout and rerun the checks above. The recorded fit used scikit-learn 1.8.0. Its tree export uses the version-specific histogram predictor format. The ranker uses a fixed 28 training epochs and exports signed 8-bit weights.

```sh
export OMP_NUM_THREADS=3 OPENBLAS_NUM_THREADS=1
node --import tsx tools/detector/headFeatures.mjs ../optisense-frames
python3 tools/detector/fitHeads.py ../optisense-frames
node --import tsx tools/detector/headFeatures.mjs ../optisense-frames --mine
python3 tools/detector/fitHeads.py ../optisense-frames --mine
python3 tools/detector/rank.py ../optisense-frames
```

### Analysis cost

In an earlier measurement on a Linux worker, the median of three warm runs of `cost.mjs` on 140 player images and 120 ability frames was 5.52 ms of CPU time per red frame, up from 2.79 ms on the previous version. Other jobs ran during the benchmark, so times will vary. This excludes video decoding and rendering. It does not predict in-game FPS. The app retains its paced Eco mode and runs the analysis in a worker.

To measure a complete Eco scan in Linux Chromium, build the website first. Replace `0,1` with two logical CPUs available to your process. For the second command you can supply a local clip and change the outline color to match.

```sh
taskset -c 0,1 node tools/profile-scan.mjs tests/drill.mp4 red eco
taskset -c 0,1 node tools/profile-scan.mjs /path/to/local.mov yellow eco
```

The profiler measures the file preview separately from analysis. It samples Linux proportional set size (PSS) across Chromium processes every half second, including the browser and renderer. Short memory peaks can fall between samples. CPU seconds come from Chromium process counters. A reading of 100% means one fully occupied logical CPU. The GPU process also runs CPU code. Its CPU counter cannot measure GPU utilization. The cloud machine used software rendering (SwiftShader).

Measured on a shared Linux worker, using the production website in a fresh Chromium window restricted to two logical CPUs, with the CPU filter and a separate browser test running. Peak PSS includes the preview. The analysis columns start with the scan button and include the time spent pacing work.

| Recording | Preview time | Analysis time | Analysis CPU seconds | Average share of one CPU during analysis | Peak browser PSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| 11.27 s MOV, 1080p60, yellow | 18.65 s | 51.98 s | 39.35 s | 76% | 879 MiB |
| 42 s MP4, 540p30, red | 5.38 s | 88.99 s | 42.05 s | 47% | 876 MiB |

These are individual measurements under load. They do not establish a speedup or a hard resource limit. The preview can briefly use more than one CPU. Browser decoding, rendering and the cost of the detector vary by hardware and recording. No hardware GPU or concurrent game was available for a frame rate comparison.

### Reference sources

- [Valorant Agent Guide](https://github.com/bibekgiri4208/Valorant-Agent-Guide-App/tree/f7b7ae84a824f0a5ea8ad9e56353a666a1461c8e/assets/abilities) supplied 116 gameplay demonstrations. [Valorstrike](https://github.com/B-Eddie/valorstrike/tree/82ed61633bb1be4af1a455a7f6c1d7085fa48c92/assets/preview/hush) supplied the four Hush demos. The [additional crop list](../tools/detector/clutter.tsv) identifies selected effects, reveals, weapon parts and scenery.
- [Valorant v6, fps on Roboflow](https://universe.roboflow.com/fps/valorant-gygiq) via [valorant-highlight-agent](https://github.com/yashmartand717/valorant-highlight-agent/tree/d2e9fd17950596aa2d12be96d49e29e59f449050/datasets), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Square images were resized to 360 × 360 and centered. We reserved the first 140 frames after a seeded shuffle and marked [68 head positions](../tools/detector/heads.tsv) in that group. The rest supplied player and background crops.
- [Detect Heads, aimanalyzer on Roboflow](https://universe.roboflow.com/aimanalyzer/detect-heads) via [aim-analizer](https://github.com/alyson-monteiro/aim-analizer/tree/1c2ea60890b4b61c7128369e38f1a471f1d627e5/roboflow), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The ten [evaluation boxes](../tools/detector/yellow.tsv) and images were scaled to 640 × 360.

## Checking downtime and HUD matching

The optional scene filter skips frozen or nearly flat frames, sustained HUD loss after a recognizable health display and likely observer screens. On the two short clips listed below at 30 fps, it skipped 221 of 230 frames of the in-game replay and none of 182 first-person frames. Both produced zero qualifying red flicks. This is a limited check of one HUD layout. It cannot identify every menu or spectator interval. Turning the filter off keeps those frames in the analysis. Skipping never rewrites a source recording or shifts the timestamps.

Map and agent suggestions use names in the filename first. Otherwise they require a close match to a labelled session with a stable minimap or ability-icon pattern. Different layouts, moving maps, short clips and conflicting labels can leave fields blank. There is no online lookup.

## Earlier public footage checks

Direct YouTube playback was unavailable during this review. These checks used publicly shared extracts. No third-party footage is bundled. No model was trained on streamers, and their settings were never used as optimizer targets.

| Source | What was available | What the review showed |
| --- | --- | --- |
| [TenZ, WASHED GAMER PLAYS APAC RANKED](https://www.youtube.com/watch?v=_yPrykaB2nE) · [source frames](https://github.com/TranHuuPhucAn/WouldYouPeek/tree/a65494376f57720ae4e9dfce482722b9a97736bb/artifacts/vod-review) | Seven stills at 28:33–28:35, 31:29, 31:36, 31:53 and 32:00 | Warm scenery, hands and a red weapon can look like an enemy outline. The remaining candidate at 32:00 appears to be on the weapon. Stills cannot establish flick timing. |
| [NRG vs FNATIC, Champions 2025](https://youtu.be/WPm6FMkZ3Qo) · [Corrode excerpt](https://github.com/SphinxNumberNine/valoscribe/tree/0a4cd1d55cb1df524fe587f39446daa81fdd4e86/tests/fixtures/pipeline) | Two minutes at 4 fps | Spectator silhouettes and facecams can trigger detections. The 250 ms frame interval exceeds the 120 ms tracking window. The app reports the timing problem and saves no session. |
| [First-person clip](https://github.com/RalphClado/RalphClado.github.io/blob/2d61881ade54274968548d9274ea8f19df49abbd/sovaepic.mp4) | Six seconds at 30 fps | A red weapon, a nearby teammate and smoke obscure the action. The app found no qualifying red-outline flicks. |
| [In-game replay](https://github.com/sleepy233/val-/blob/a4f8127ec9114fbbbd5bd5874acdb0b372c221ae/Clean_2k_2025-09-21.mp4) | 7.67 seconds at 60 fps | Before the size and fill checks, the tracker followed a silhouette behind a wall and tiny distant markers. The revised detector scored no flicks on this clip. Effects after a kill can obscure a real head. |

## Earlier red detector checks

Raising the red threshold everywhere broke a single weapon skin into several small shapes. Instead, the detector keeps weak edges connected while requiring at least two distinctly red cells in a component. It rejects large filled silhouettes when at least a quarter of the cells are surrounded by solid red. That version skipped targets with an estimated head diameter under two analysis grid cells. The current yellow detector also checks smaller shapes.

The table counts **red outline candidates across all frames** before tracking or scoring. One target visible for ten frames can count ten times. The same inputs went through [version 0.1](https://github.com/michaelms0912/Optisense/blob/v0.1.0/src/vision.ts), the previous detector at [7e7b7df](https://github.com/michaelms0912/Optisense/blob/7e7b7df/src/vision.ts) and the initial player filter in `c704605`. The stills were cropped to the player with FFmpeg's `crop=864:486:16:66`. All three sources were scaled to 640 × 360 and decoded as RGBA. These counts use the outline stage directly so they also cover the broadcast rejected by the app.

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
- Website tests cover side-by-side slow motion, the practice view, local detection feedback, clip details, calendar comparisons, player reports, mousepad fit and crosshair preferences. They also check the preview ring and ignored areas, the import queue with a damaged file, keyboard shortcuts, moving and adding flicks by hand, backup and restore, CSV export, the progress chart, the guided test, phone-sized layouts and use without a connection.
- Account tests run against Firebase's local emulators. They cover sign-up, Google sign-in, password reset, changes from two devices, offline changes, sign-out, account deletion and the database rules. They do not prove that a real Firebase project is set up correctly.
- Browser checks run against the production files in Chromium or Chrome over loopback. The packaging script checks the Windows GUI header and compares the embedded dashboard byte for byte. Native Windows launch, real-game CPU impact and Vanguard compatibility still require separate testing.
