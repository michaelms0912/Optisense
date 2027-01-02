# Optisense

**[Open Optisense](https://michaelms0912.github.io/Optisense/)**

Review your aim after a Valorant session. Optisense reads a finished recording on your computer and marks where it thinks each target's head was. Check the replays before using the results to compare sensitivity settings.

There is nothing to install. Open the website in a current version of Chrome or Edge on a computer. Your videos are never uploaded.

History stays in this browser by default. On sites with [accounts enabled](docs/accounts.md), you can sign in with Google or an email address to sync your results across computers.

## Optional Windows download

The website has every feature. The download is an older version, 0.2.1, for people who prefer a separate window.

**[Download Optisense for Windows](https://github.com/michaelms0912/Optisense/raw/refs/tags/v0.2.1/downloads/Optisense.exe)** · [Release notes](https://github.com/michaelms0912/Optisense/releases/tag/v0.2.1) · [SHA-256 checksums](downloads/SHA256SUMS.txt) · [Build from source](desktop/README.md)

The experimental Windows 10/11 x64 launcher is unsigned and needs a current installation of Microsoft Edge. It opens the dashboard in a dedicated app window. Windows may show a reputation warning. Native Windows launch, gameplay FPS impact and Vanguard compatibility remain unverified.

![A practice drill overflick in Replays. The estimated head is just left of the crosshair.](docs/replay.png)

## Check a replay

Choose **Inspect a real flick** on the homepage to jump directly to the measured landing in the match sample. Drag the frame slider to follow the approach. The comparison starts only on request.

To start at the beginning, select **Why Optisense** and press **Start comparison**. Drag the divider to compare the original recording with the head estimate and a magnified view. Pick a timestamp or use the arrows to step through measured frames. Scrolling leaves your frame and divider in place. **End comparison** returns to the still image.

Select **Try a sample** to open an 11-second Valorant recording in **Duels**. Play it in slow motion or select a time in the clip index to inspect the head estimate. The sample has one scored flick and three other encounters. Its mouse settings are examples. Sample edits stay out of your history and your sensitivity results.

**Replays** groups the current clip’s **Flicks** and **Duels** with the cross-session **Library**. The recording picker switches clips without leaving the current view.

The dashboard draws charts as they come into view. Turn on reduced motion in your device settings to skip the animations.

Choose **Analyze recording** for your own clip. You can also drop it onto the mouse image. The numbers next to the mouse open your default settings. The website opens on the homepage every time. If you have saved recordings, select **Dashboard** to open your latest session. Select the Optisense logo to return to the homepage.

Select the ruler under the mouse to switch between effective DPI and the distance in centimeters for a full turn. Choose the DPI or sensitivity label to edit the settings.

Open **Appearance** from the three dots in the top-right corner of any page. Choose a background and an accent independently. Use the plus button in either row for a custom color. Optisense keeps the interface dark and adjusts brightness when needed for contrast. The accent also changes the mouse lights. **Reset colors** restores Carbon and Lime while keeping the replay crosshair. Your choices stay in this browser. Flick outcomes and head markers retain their own colors.

Hover over a heatmap point to inspect a flick. With multiple flicks, you can filter the map and use the arrows below the chart. The line follows the crosshair relative to the head up to the first stop. If the trace is missing or interrupted, only the landing appears. Select a point or use **Replay** to open the recording. Choose **Replays** to browse the list. The video starts paused at the estimated first stop or reversal. Play at 0.25×, 0.5× or normal speed. Step between detected frames or select **Landing** to return to the stop.

- A solid green ring marks a head position estimated from the outline in that frame. The crosshair shows screen center.
- A dashed ring estimates a position between nearby samples. The ring disappears beyond the measured track, across a gap longer than 75 ms, or when the evidence suggests the target vanished or changed. A brief break in the silhouette can still show a dashed ring if the outline remains visible near the head and torso.
- Use **3× zoom** and toggle **Show markers** to compare the estimate with the recording.
- If the ring misses the head, choose **Move ring** and drag it into place. The flick is scored again. You can also change its outcome directly. **Undo manual fix** brings back the detection.
- If the ring follows the wrong object, choose **Exclude flick**. Results update immediately. The replay stays available if you want to restore it.
- If a flick is missing, choose **Add a missed flick** and mark the head at the start and at the landing. Flicks added by hand count toward accuracy and speed. They have no smoothness or shakiness.

| Key | Action |
| --- | --- |
| Space | Play or pause |
| ← → | Previous or next detected frame |
| L | Jump to landing |
| N, P | Next or previous flick |
| X | Exclude or restore the flick |
| M, Z | Markers, 3× zoom |
| T, F | Aim trail, fullscreen |
| C | Cinematic view |

**Simulate sensitivity** overlays the recorded path in white and a dashed projection at another sensitivity. The slider covers up to 25% on either side of the recorded value. The model scales the turn to a stationary head at 103° horizontal field of view, with unchanged hand motion and DPI. Compare distances from head center at landing. Zoom, target movement and strafing can distort this estimate. Only included, measured flicks with continuous tracks qualify. The projection never changes results.

Open **Library → Build a highlight reel** for the fastest accurate stops, largest overflicks, first bullets outside the ring, spray control issues or a matched before and after. Review the selected clips and attach any missing recordings. Export a silent WebM at 0.25×, 0.5× or 1× with head markers. The full screen is visible, including names and chat.

The trail shows the crosshair relative to the moving head over the last 300 ms. It breaks across gaps. The detection percentage reflects track evidence, including sample count and consistency of apparent size. It cannot tell you whether a shot hit.

**Auto bookmarks** selects distinct moments such as the largest overshoot and fastest accurate flick. **Play highlights** visits them in time order. Choose **Download clip** for a single annotated replay or **Download reel** for multiple bookmarks. The browser encodes a silent WebM locally at 0.5× speed, up to 720p at 30 fps. Export needs WebCodecs and VP8 encoding support.

Use the replay timeline to jump to a landing. Arrow keys step between flicks. **Use recurring mistakes for the reel** picks up to six examples of the same miss or repeated corrections. In **Library**, **Compare before and after** pairs two recordings at different sensitivities when the setup and flick direction match and starting distances differ by at most 3% of screen width.

Open **Detection audit** below Overview, Replays or Duels on a new analysis. Filter by accepted or rejected tracks, select a timestamp and check the marker against the recording. A rejected track may show an enemy without a measurable flick. If a shape is available, label it for future scans with the same outline color. The audit keeps the first 10,000 decisions per recording. You can export the log as JSON. Scored flicks are stored separately.

You can exclude or restore flicks even after a restart without reattaching the file. Reselect the original recording to play it, mark frames or run another scan.

## Review a duel

Open **Duels** and select a time in the clip index. Alongside included flicks, the index can show an encounter when the detector tracks a target near the crosshair around a possible shot. This lets you review an angle you were already holding without counting it as a flick in the optimizer.

Below the player, review the main finding and any secondary finding for that duel. Select a timestamp to verify the evidence and try the suggested practice cue. Only your result marks establish a kill or whiff. Tag pressure as High or Normal to compare those fights in Progress.

In **Movement comparison**, choose a row to revisit its duels. The estimates use relative screen motion and your Swing or Hold tags. You can confirm or correct wide swings, close peeks, stationary holds, strafing duels, transfers and vertical adjustments. Tag crouch sprays by hand. **Confirmed only** uses your movement tags and marked transfers. **Unclassified** declines an estimate. Only included flicks count toward flick speed and accuracy.

Scrub the whole recording or enter a time like `01:12.500` and press Enter. The standard white ammo counter in a 16:9 recording can provide jump points when the count drops by one. Cropped, shifted or obscured counters can leave gaps. Check the shot frame before marking it.

When the first shot has a tracked head, **Ammo estimates** groups counter drops up to 250 ms apart. It treats two or three shots as a burst and four or more as a spray. A gap in the counter can split one sequence into several. Switch to **My marks** for shots you verified. These estimates stay separate from confirmed marks and sensitivity recommendations.

1. Pause on the first shot. Check the ring or click the head to set it yourself, then choose **Mark first bullet**. For each later shot, choose Burst, Spray or Transfer and select **Add shot**. Place the ring on the new target for a transfer.
2. Mark a kill or whiff on the result frame. **Fast kills** shows kills within 250 ms of the marked first bullet. **Drift spikes** jumps to sustained increases of more than 1.5 head radii in the crosshair-to-head gap within 350 ms of a landing or closest approach.
3. Tag **Swing** when you cleared an angle or **Hold** when you waited for a peek. Under **Reaction time**, mark the first frame showing the enemy and the start of your aim movement to replace the estimate in the table, coaching checks and CSV export. The median and 90th percentile (p90) use only available timings.
4. Tag the terrain and filter **Head level by angle** to compare level ground, stairs, ramps and elevation changes. The grid shows where the target appeared on screen and how high you aimed at flick start or first detection. Select a count to cycle through those frames. **Blind spots** flags a direction after two flicks take at least 35 ms and 25% longer than the clip median for a similar distance, with at least five samples in that distance group.

**First bullet vs. spray** compares the share of marked shots with the crosshair inside the ring and the median vertical offset in head radii. Positive values mean high aim. Shots without a ring contribute timing only. Recoil and target movement can both change alignment. The recording alone cannot confirm a hit.

## Review spray control

Open **Overview → Spray control** under Aim breakdown, or choose **Review spray control** in Duels. The sample recording has two sprays. Select the eight-shot sequence near 00:10.417. The first five shots have head positions. Shots two and five use interpolation through brief flashes. The last three have timing only. You can see when the crosshair dropped below the head and jump to the frame that prompted the observation.

Optisense groups four or more shots on the same target, 40–250 ms apart. Choose a start time and select any shot number to pause on its frame. Each dot shows the crosshair relative to the estimated head center. The dashed ring represents one head radius. The chart labels interpolated positions. A missing ring means timing only. You can also mark your own sequence in Duels and choose **My marks**.

The explanation uses the longest uninterrupted stretch of at least four measured shots. A possible overcorrection requires two consecutive offsets of at least 1.1 head radii along one axis, a crossing near the head, then two offsets at least as far on the other side. A target transfer starts a new sequence and needs new head marks. View the clip to check whether movement or intentional recoil control explains the shift. The chart cannot recover bullet impacts or mouse inputs. Spray feedback does not change sensitivity advice.

New scans follow a visible target for up to 1.5 seconds after landing within the existing 64-sample limit. Older analyses may have shorter tracks. Back up your history before rescanning a saved clip, since rescanning replaces manual edits.

## Correct a saved session

In **History**, choose **Edit** next to the recording. You can fix sensitivity, DPI, resolution, polling rate, mode, recording date or review status without the video. Saving updates the optimizer groups and keeps the detections, exclusions and manual fixes. Your defaults for new recordings stay the same. Selecting the same recording for import also offers a shortcut to the editor.

Changing the enemy outline, ignored areas or analysis quality requires the original recording. You can also choose **Run analysis again** with the same settings. Back up your history first. A successful scan replaces the previous detections and clears exclusions, manual fixes and duel annotations. Cancelling, selecting a different video or getting no detections leaves the previous analysis intact.

Version 0.1 saved only the landing position. Through version 0.2.0, the app also omitted the original start timestamp from saved sessions. Run analysis again for a full track or to correct an older replay that shows the wrong frame after a trim or remux.

## Analyze a session

1. Record with your usual screen recorder. Leave Optisense closed while playing. Capture the full game view with a centered crosshair. Try a short range drill with stationary targets first. Use H.264 MP4 at 30 fps or higher. WebM, MKV and MOV support depends on installed codecs.
2. After playing, choose **Analyze recording** or drop the video on the home page. Check the DPI and sensitivity. Expand **Resolution & polling** if you need to change either value. Match the game mode and enemy outline color. For streamer footage or edited highlights, select **Review only** to keep the session out of your optimizer.
3. Check the preview before the full scan. It samples up to 32 frames, so it can miss a short peek. For one new recording, Optisense can select a different outline color if the current color appears in fewer than four frames and another color has at least three times as much support, with repeated, distinct head positions. Use the undo button or choose **Enemy outline** yourself. Batches, guided runs and edited sessions keep their settings. Scrub to a visible enemy and step through adjacent frames to check the ring. Distant or dim outlines can still be hard to track. Drag over a facecam, weapon or overlay to ignore that area.
4. Start analysis. You can select several recordings at once and they are analyzed one after another. The detector checks the outline and body shape against a local model fitted with player images and frames from 120 ability demos. A decoy can still look like a player. Small or partly hidden enemies may go undetected. In Replays, press **X** to exclude a bad detection from your results. [See the validation notes](docs/validation.md) for measurements and limitations.
5. Test any suggested change with the **Guided test** in Optimizer. It alternates two settings over four recordings, tells you what to play next and compares the results at the end. Each run needs at least 20 flicks. Keep weapon, movement, recording quality and target distance consistent. Optisense never changes your game settings.

![The overview after analyzing the included practice recording](docs/overview.png)

**Recording check** uses the preview frames to look for soft edges, uneven frame timing, enemy visibility, ammo counter contrast and a crosshair color that might overlap the selected outline. It runs before the scan without a second decoding pass. Short encounters can fall between sampled frames.

For a first-time user study, use the [moderator instructions](docs/usability.md) and [blank worksheet](docs/usability.csv).

## After a scan

Start in **Overview**. The large number tells you which sensitivity to keep or test. Read **Why** for the evidence behind it. Confidence is a score out of 100 for that evidence. It cannot predict how many shots you will hit. The next step depends on the clip. If there isn’t enough evidence to check whether you tend to overshoot or stop short, you’ll see how many more flicks to record and which directions to include. **Reuse these settings** copies the setup into a new import. Rate your warm-up separately for the new recording.

**See breakdown** shows how accuracy, control, speed and timing consistency contributed to your score. Timing consistency requires at least two flicks and control requires a measured path. The remaining factors share any unused weight. The thin marks compare your points with the last earlier recording at the same sensitivity and setup. Each clip needs at least 15 included flicks for that comparison. A score reflects where your aim stopped. It can’t confirm a hit.

Choose **History → Show → Needs review** to find unfinished reviews across recordings. Open the flagged flicks and check the ring against each target. Choose **Confirm enemy** to include a flick or label the object to keep it excluded. You can skip a frame and return to it, or undo the last decision during review. After reopening the site, choose the original video to see the footage again.

When a change is suggested, **Test this sensitivity** opens the comparison with the proposed value filled in. **Review mistakes** opens the first example in your recurring mistake reel when one is available. You can step through those examples before committing to a test.

In **Optimizer**, expand **Why this recommendation?** to see which clips count, why others were left out and how confidence was calculated. **Check impact** shows what would change if you left out one other recording. It keeps the original history intact.

Press **?** or choose **Guide** to search for help. Try “no enemies” if a scan came back empty. Select a result to jump to the matching paragraph.

**Optimizer → Sensitivity by situation** compares holds, swings, transfers, strafing duels, high-pressure fights and apparent near or far targets. Tag the fights in Duels. An apparent head diameter of at least 2.4% of screen width counts as near and up to 1.6% as far. Zoom changes apparent size. A setting qualifies for a situation after two runs with at least 15 matching flicks each and 40 in total. On the sensitivity curve, each supported setting shows the mean and spread of full run scores. Gaps between tested values remain unverified.

## Follow your progress

In **Overview**, expand a row in **Aim breakdown** for an explanation. Use **Tools** to compare your scores with the mouse travel needed for a comfortable turn.

**Progress → Aim fingerprint** compares matching recordings at a selected setup. Select a metric and drag the two sliders to compare one period with the preceding runs. Pressure uses only tagged flicks. Spray alignment uses the longest continuous section of each measured spray, with marked sprays taking precedence over ammo estimates.

**After a sensitivity change** compares balanced scores with the previous setting using up to five earlier full runs. A baseline requires two or more runs with at least 15 flicks each and 40 total. Two consecutive full runs at or above the baseline minus three points count as a return to that level.

**Progress → Create report** saves a customizable PNG covering all matching runs at the selected sensitivity. Display name, sensitivity advice and a replay frame are opt-in. Check the preview for identifying details before sharing.

Choose a 5, 10, 15 or 30 minute routine in **Practice**. Starting the timer or checking the first drill sets the baseline on this device. Save the final fifth for a retest. The first new recording with matching settings and at least five included flicks is compared with that baseline. It must have been recorded and imported after you started.

Expand **Session trend, distance and fatigue** to compare the first, middle and final thirds of your flicks. In **Optimizer → Warm-up and fatigue**, select **Warm-up duration** to compare matching runs by warm-up minutes. Each duration needs at least two runs of 15 or more included flicks and 40 total. A lead of five accuracy points prompts another test when the available playing-time data is comparable.

**How warmed up were you?** Give a recording a rating from 1 (cold) to 10 (fully warmed up), or leave it blank. In a batch, set the rating beside each filename. To change or clear it later, choose **History → Edit**. You don't need to reattach the recording.

In **Progress**, compare flick accuracy at each warm-up rating. Each included flick counts once. Choose the same game mode and compare similar drills, since different targets and settings can change the result. Your rating leaves the score unchanged. A cold start or a repeated drop under similar conditions can prompt a retest before a sensitivity change. Open **Clip details** to add warm-up minutes and minutes played before the clip.

Use the **Progress** calendar to open a day's recordings and compare accuracy, timing consistency or warm-up across days. Map patterns combine measured starting angles with your terrain and engagement tags. Monthly results compare consecutive calendar months when both contain recordings. Review-only clips and the sample are left out.

### Practice with a recording

Open **Practice → Practice these flicks** for ten reps. When the clip has several directions, use the selector to work on one. Optisense uses the measured angle to the head at the start of each included flick. It prioritizes missed stops and uses successful ones when there are no usable misses. It varies the distance for repeated angles and scales targets to fit the screen. You can use a saved clip without reattaching the video.

Press the center cross and then the target. The next press inside the field counts. Choose any result to check your landing or select **Review original** to open the corresponding replay. **Retry misses** repeats only misses. **Repeat all** compares the previous full round in the same dialog when the field size and input method match. The median includes hits and misses. These are browser pointer exercises. Click times measure the interval between presses. Game sensitivity, reaction times and optimizer scores stay separate.

For timed warm-ups, the selected clip supplies the scores. A suggested drill needs at least five measurements with two or more issues affecting at least 20% of attempts. Tracking cues count only accurate first stops that stayed on target for 80% of follow-up frames or less. These are coaching thresholds. A pattern that recurs in at least two of the three most recent earlier clips with the same setup and sensitivity gets priority within its frequency group. Open a skill below the timer to check the examples behind it.

**Import retest** reuses the baseline settings even if you have another clip open. The warm-up check explains skipped recordings and shows a next step for the trained skills. A single comparison can’t establish that practice caused the change.

Search **History** by filename, map or agent. Filter by game mode, sensitivity or review status and sort by recording date, accuracy or score. Backups still include all sessions and CSV exports include every flick. Restoring adds missing sessions and keeps the newest copy of those you already have.

## Review and practice

- **Clip details** accepts map and agent names. Blank fields on import use names in the filename or a strong match between the current HUD and a labelled recording. Check guesses in **History → Edit**. Rotating minimaps, HUD changes and ambiguous matches can leave fields blank.
- The preview checks resolution, frame rate and lighting. **Scan options → Skip downtime** leaves out nearly blank or frozen frames, likely replay screens and long HUD disappearances. It preserves the video and timeline. Turn it off to scan unusual footage. Remaining time is estimated per recording.
- **Replays** shows a confidence band based on the outline and track. Low-confidence flicks start excluded. Confirm an enemy or restore the flick to include it. Label a map object, ability, fallen agent or teammate to exclude it. Matching shapes can flag future flicks for review. Editing an outcome and excluding a flick without a label leave the matching rules alone.
- **Library** searches individual flicks and aligns two slow-motion replays at their first landings. **Find similar** looks for a comparable direction and distance at another sensitivity. **Correction history** shows the latest edits and labels per flick, the number of personal examples and matches awaiting review. Changing a label affects future scans. Demo and review-only sessions stay separate.
- **Practice** links each skill to measured examples and builds a short routine from repeated mistakes. The timer and checklist are saved on this device.
- **Optimizer** plots accuracy, score, smoothness and flick time. Select a setting to see the recordings behind it. The optimizer checks performance across days. It compares tagged movements, starting distances and horizontal versus vertical flicks separately when each has enough observations. Opposite miss patterns can trigger a retest. It checks whether the proposed change depends on unusually low scores. All runs remain visible. It also checks whether the lead exceeds normal variation between runs and holds up without cold starts or late losses of control. An earlier low score at the proposed setting can prompt a retest.
- After repeated trials at three comparable settings no more than 20% apart from their neighbors, use the slider to estimate results between them. The band reflects variation across runs and the error when estimating the middle setting. Only measurements count toward recommendations.
- **Progress** links each personal best to its recording and groups clips by local recording date.
- **Tools → Detector benchmark** runs the current detector on the included match and practice recordings. Check head precision, recall and flick counts, then download the results. See [test data and limitations](docs/validation.md#match-recording-and-flick-timing).
- **Tools** includes mousepad fit and replay crosshair preferences. On the website you can check offline availability and see installation options for your browser.

When you choose a recording already in History, **Open saved results** reattaches the file without another scan. **Scan options → Check for updates** compares the detector build identifier with the website. Reload to use a new release. Saved sessions keep their previous results. The standalone build bundles its detector and works offline.

## CPU use

| Mode | Visual analysis | Behavior |
| --- | --- | --- |
| Eco (default) | Up to 20 frames/s | Paces work around playback speed with extra idle time. Pauses while its window or tab is hidden. |
| Balanced | Up to 30 frames/s | Scans faster and samples more of a quick flick. |
| Full | Every decoded frame | Gives the best time resolution with the highest workload. |

**Scan options** can pause any quality level when the window loses focus. The browser requests hardware decoding when supported. Optional WebGL filtering checks outline colors in parallel and falls back to CPU on failure. Transferring pixels can outweigh the benefit on some systems. The scan displays an approximate frame buffer budget, excluding total browser memory, and an estimate of time remaining. Balanced and Full give extra idle time to slow batches and small CPUs.

For clips up to 32 seconds, the preview reads samples in time order to reduce repeated decoding. During long scans, the worker releases old, unscored holds once the ammo counter can no longer confirm a nearby shot. This leaves the stored flicks and confirmed encounters available for review.

One worker analyzes 640-pixel-wide frames and exits when the job ends or you cancel. Video codecs may still decode intervening frames and use additional CPU threads or GPU resources. Eco has no fixed CPU cap. Pause, cancel or close the app before playing again. Recording overhead depends on your recorder.

## Reading the results

The detector estimates the head near the top of an upright colored outline. Heatmap dots show the offset from that estimate to screen center at landing. An accurate flick lands near the estimated center. The app cannot see your clicks or confirm hits. Enemy movement, recoil, compression and occlusion can all affect measurements.

Smoothness measures path efficiency. Shakiness, tracking and corrections use up to 350 ms after landing. Height error measures the initial vertical gap as a fraction of screen height. Reaction time estimates the delay from first visibility to movement when both are observable. Accuracy is also broken down by direction and by how far away the target was. eDPI is DPI × sensitivity, and cm/360 is the mouse movement for a full turn in Valorant.

After a sensitivity switch, Optisense can recompute what it would have suggested from earlier recordings and compare subsequent scores. This requires at least two full, rested runs and 40 flicks on each side. It cannot know what advice you saw, determine which part of your arm moved or prove that a setting caused a change.

A local decision tree looks for links between misses and movement in earlier runs, then checks whether the same pattern recurs. Additional coaching rules cover limited history, directional differences and possible fatigue. A late drop in both score and control can prompt a break.

Initial sensitivity adjustments require at least 30 comparable flicks, evidence in both directions and a clear imbalance. Changes are capped at 7.5% for these exploratory tests. Repeated trials can identify a better tested setting or range. **Training priority** changes how repeated tests rank settings. **Lock sensitivity** pauses recommendations and guided tests on this device until you unlock it. The stability score is 100 minus twice the population standard deviation of test scores for comparable runs at that setting. A high score means consistent performance and can occur even at low accuracy. The balanced session score weights accuracy at 50%, control at 20%, speed at 15% and timing consistency at 15%. Mode, DPI, resolution, polling rate, outline color and analysis quality must match. Confidence reflects available evidence. It cannot predict your chance of improving.

## Privacy and game boundaries

Video is always processed on your computer. It is never uploaded, and there are no analytics. Optisense saves settings, filenames, optional clip details, detection decisions and labels, duel annotations, compact HUD and outline patterns, a partial file fingerprint and derived events in your browser. It keeps no extra copy of imported footage.

If you sign in, the same data without the video is also stored in your account with Google's Firebase service, so it follows you to other computers. The website contacts Google when you open the sign-in window or return while signed in. Signing out removes the account's history from that browser. **Delete account** removes it everywhere. [See what is stored](docs/accounts.md#what-is-stored-online).

Reselect the original recording to replay after restarting. Deleting a session removes its analysis and leaves the recording alone. For the Windows download, see [desktop storage and removal](desktop/README.md). Edge's own policies and services still apply.

Optisense provides post-match review only. It has no game hooks, memory access, code injection, mouse control or live game overlay. This independent project has no confirmed Riot approval. Check the [current Riot developer policies](https://developer.riotgames.com/docs/valorant) before use.

## Development

Use Node.js 24 and npm. From the repository root, run `npm ci`, then `npm run dev` to start Vite. Analysis requires WebCodecs in a secure context such as localhost.

```sh
npm test               # logic
npm run build          # single page for the Windows download
npm run test:browser
npm run build:web      # website, in dist-web
npm run test:web
npm run test:benchmark  # rerun the detector in the built website
```

Pushing to `main` tests and publishes the website with [GitHub Actions](.github/workflows/deploy.yml). In the repository's **Settings → Pages**, the source must be **GitHub Actions**. [Set up accounts](docs/accounts.md) to turn on sign-in and to test it locally.

The browser tests use Python 3, FFmpeg with libx264, FFprobe and Chromium with H.264 support. Set `CHROMIUM_PATH` if Chromium is outside `/usr/bin/chromium`. They generate a 720p60 clip and serve the production files on a temporary loopback port. The match sample in `src/sample.mp4` is a silent 1080p60 encode of the supplied recording. The synthetic practice drill in `tests/drill.mp4` can be regenerated with Pillow and `python3 tests/sample.py tests/drill.mp4`. After changing the match or the detector, run `node tools/sample-events.mjs` to refresh the match markers. The sample opens with these measurements so visitors can review it without running the video scanner.

`npm run build` produces a self-contained `dist/index.html` that cannot use the network and has no accounts. See [Windows build instructions](desktop/README.md) for packaging. Bundled library and font notices are in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) and in **Guide**.

### Publish at a separate address

To use a free `netlify.app` address, [import the existing GitHub repository into Netlify](https://app.netlify.com/start) and select the `main` branch. Pick an available project name, such as `optisense`. [netlify.toml](netlify.toml) sets the build command and publish directory. Netlify can rebuild on each push alongside GitHub Pages.

Your saved sessions stay in the browser on the original site. To move them, choose **Dashboard → History → Back up** there and **Restore backup** on the new site. If you enable accounts, also add the new hostname to Firebase's authorized domains.
