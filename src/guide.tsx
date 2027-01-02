import { useState, useRef, useLayoutEffect, type KeyboardEvent } from 'react'
import { guideIndex, guideResults } from './guideSearch'
import licenses from '../THIRD_PARTY_NOTICES.txt?raw'
import { FAST_KILL_MS } from './duelLogic'
import { Modal } from './modal'
import { hasAccounts } from './library'
import { RUN_FLICKS } from './trial'
import './guide.css'

const topics = [
  {
    label: 'First recording',
    title: 'Start in the practice range',
    body: (
      <>
        <p>
          Pick two stationary targets and flick between their heads in both directions. Record your full
          view in landscape at 30 fps or higher. Keep the crosshair centered and the enemy outlines
          visible. A continuous H.264 MP4 is a good first clip.
        </p>
        <h4>After you play</h4>
        <p>
          Drop your recording on the home page or choose <b>Analyze recording</b>. Check the DPI,
          sensitivity, game mode and enemy outline color. Expand <b>Resolution &amp; polling</b> to
          change those values. If you select several clips, they share these settings.
        </p>
        <p>
          Check the rings in the preview, then start the scan. Once it finishes, select a dot on the
          flick heatmap to see that moment in Replays.
        </p>
        <h4>What should I do next?</h4>
        <p>
          Start on Overview. Check any flagged flicks before acting on a recommendation. Choose
          <b> Reuse these settings</b> to import another clip with the same setup. Rate the new clip
          separately. Open <b>See breakdown</b> to check the score against a previous run.
        </p>
        <h4>Watching someone else?</h4>
        <p>
          Choose <b>Review only</b> for a streamer’s footage or edited highlights. That keeps the clip
          out of your progress and sensitivity comparisons. Spectator outlines can reveal players behind
          walls and distort the results.
        </p>
        <h4>How do I change the colors?</h4>
        <p>
          Open the three dots in the top right for <b>Appearance</b>. Choose a background and accent or
          use the plus buttons for custom colors. Brightness adjusts to keep text readable.{' '}
          <b>Reset colors</b> keeps your replay crosshair.
        </p>
      </>
    ),
  },
  {
    label: 'Scan settings',
    title: 'Check the outline first',
    body: (
      <>
        <p>
          The preview samples up to 32 frames. A short peek can fall between samples. If you use yellow
          outlines, set <b>Enemy outline</b> to <b>Yellow</b>, drag the slider to a visible enemy and
          step through nearby frames. Check that the ring stays on the head.
        </p>
        <p>
          If rings land on a facecam or weapon, drag over that area to ignore it. Keep the area small
          because targets inside it will disappear too.
        </p>
        <h4>Recording check</h4>
        <p>
          Open <b>Recording check</b> before scanning. It checks for uneven frame timing, soft edges and
          a possible crosshair color conflict. It also looks for contrast at the standard ammo counter.
          The samples can miss brief fights, so scrub to a clear target and check where the ring lands.
        </p>
        <h4>Clip details</h4>
        <p>
          Labels come from the filename or a close match to the minimap and ability icons in a clip
          you’ve already labelled. A rotating map or hidden HUD can leave them blank. Change either in{' '}
          <b>History → Edit</b>.
        </p>
        <p>
          In <b>Scan options</b>, <b>Skip downtime</b> leaves out flat or frozen frames, likely replay
          screens and stretches where the usual HUD disappears. It keeps the original video and
          timestamps intact. Turn it off for unusual layouts or missing footage.
        </p>
        <h4>Choose an analysis quality</h4>
        <dl>
          <dt>Eco</dt>
          <dd>
            Up to 20 fps. Uses less CPU and pauses when{' '}
            {__WEB__ ? 'the tab is hidden' : 'you minimize the window'}.
          </dd>
          <dt>Balanced</dt>
          <dd>Up to 30 fps. Try this if Eco skips a quick flick.</dd>
          <dt>Full</dt>
          <dd>Checks every decoded frame. Use it for quick movements in high frame rate video.</dd>
        </dl>
        <p>
          Under <b>Scan options</b>, turn on automatic pause to stop work when you switch windows.
          Optisense checks window focus. It never checks which game is open. Eco still pauses when
          hidden. The memory estimate covers frame buffers only.
        </p>
        <p>
          Optisense requests hardware decoding when supported. The optional WebGL filter moves outline
          color checks to the GPU. Leave it off if a scan takes longer. Changing quality between sessions
          can affect which flicks the optimizer compares.
        </p>
        <p>
          {__WEB__ &&
            'Check for updates compares your detector with the latest website build. Reload to use a new version. '}
          Saved results stay as they were until you choose to scan again.
        </p>
      </>
    ),
  },
  {
    label: 'Replay controls',
    title: 'Check a landing in slow motion',
    body: (
      <>
        <p>
          Choose 0.25× speed and press play. The crosshair stays at screen center. A solid ring marks a
          head estimate from that frame. A dashed ring estimates a position between frames. The ring
          disappears when the outline vanishes, the target jumps or tracking stops for too long.
        </p>
        <dl className="manualKeys">
          {[
            ['Space', 'Play or pause'],
            ['← →', 'Step between detected frames'],
            ['L', 'Return to the landing'],
            ['P N', 'Previous or next flick'],
            ['X', 'Exclude or restore a flick'],
            ['M', 'Show or hide markers'],
            ['Z', 'Toggle 3× zoom'],
            ['T', 'Toggle the aim trail'],
            ['F', 'Toggle fullscreen'],
            ['C', 'Toggle cinematic view'],
          ].map(([keys, action]) => (
            <div key={keys}>
              <dt>
                {keys.split(' ').map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </dt>
              <dd>{action}</dd>
            </div>
          ))}
        </dl>
        <p>
          Select a mark on the match timeline or use its arrow keys to step through flicks. The trail
          shows crosshair travel relative to the target. Turn on{' '}
          <b>Use recurring mistakes for the reel</b> to review up to six examples of a repeated error.
          Choose <b>Play highlights</b> to watch them in time order. Download a clip or a reel with the
          markers and trail as a silent half-speed WebM. Export needs a browser with VP8 encoding.
        </p>
        <h4>Simulate sensitivity</h4>
        <p>
          In <b>Replays → Flicks</b>, select a measured flick with a continuous head track. Choose{' '}
          <b>Simulate sensitivity</b> and move the slider. White shows the recorded path. The dashed line
          shows a different sensitivity at the same DPI. Compare the distance to head center at the first
          stop. This assumes a stationary target, identical hand motion and a 103° field of view.
          Strafing, zoom or an incorrect ring can change the estimate. Simulations never enter your
          results.
        </p>
        <h4>Build a highlight reel</h4>
        <p>
          In <b>Replays → Library</b>, choose <b>Build a highlight reel</b>. Select your best flicks,
          large overflicks, first shots outside the ring, spray issues or a before and after comparison.
          Choose a speed, check the selected clips and attach any missing recordings. The silent WebM
          includes the visible game screen. Check for names and chat before sharing.
        </p>
        <h4>Check the detector</h4>
        <p>
          Open <b>Detection audit</b> below a new scan to see why a track was accepted or rejected.
          Select a row to check the marker in the original frame. A real enemy can be rejected if there’s
          no clear flick. Label a rejected shape to help check future scans of the same color. Choose{' '}
          <b>Unlabeled</b> to remove that example.
        </p>
        <h4>Review flagged flicks</h4>
        <p>
          Low confidence or a match to a rejected outline can put a flick in review. Choose
          <b> Check flagged flicks</b> in Overview. Confirm an enemy or select what the detector followed
          instead. Skip an uncertain call to leave it excluded. You can undo the last decision. After
          restarting, choose the original recording to see the footage.
        </p>
        <h4>Correct a detection</h4>
        <p>
          Choose <b>Move ring</b> to drag the marker onto the head at landing, or change the outcome
          directly. <b>Undo manual fix</b> restores the estimate. Use <b>Detected target</b> to label an
          enemy, ability, teammate, fallen agent or map object. Only enemy labels keep the flick in your
          results.
        </p>
        <p>
          The percentage summarizes how much evidence supports the track. It cannot predict hit chance.
          Low-confidence flicks start excluded. Choose <b>Enemy</b> or <b>Restore flick</b> to count one.
          A close match to rejected shapes can also flag a future flick. Open{' '}
          <b>Library → Correction history</b> to see saved labels and similar outlines. Clear a label to
          remove that example from future scans.
        </p>
        <p>
          Choose <b>Add a missed flick</b> and mark the head at the start and landing. These two points
          give you timing and accuracy. Smoothness and shakiness need a longer track.
        </p>
      </>
    ),
  },
  {
    label: 'Duels',
    title: 'Review a duel frame by frame',
    body: (
      <>
        <p>
          Select a time in the <b>Clip index</b>. An encounter is a target tracked near your crosshair
          around a possible shot. You can review it even when there’s too little movement to score a
          flick. Encounters stay out of the optimizer.
        </p>
        <p>
          Drag the timeline or type a time like 01:12.500 and press Enter. When the ammo counter drops,
          Duels may suggest a time. Step through the footage to verify when the shot fired.
        </p>
        <h4>What happened in this duel?</h4>
        <p>
          Mark a whiff or kill after watching the result. Below the player, select the time beside a
          finding to check the evidence. Start with the first suggested drill. A crosshair outside the
          ring does not prove a miss, and the footage alone cannot establish why a player died. Use the
          pressure selector to compare high-pressure fights with ordinary ones later.
        </p>
        <h4>Compare the first bullet with later shots</h4>
        <p>
          When the ammo counter is readable and the head is tracked, <b>Ammo estimates</b> groups drops
          up to 250 ms apart. Two or three shots count as a burst and four or more as a spray. Switch to{' '}
          <b>My marks</b> to see only the shots you checked.
        </p>
        <p>
          Pause on the first shot. If the ring is missing or misplaced, click the head and adjust the
          ring size. Choose <b>Mark first bullet</b>. For each later shot, select Burst, Spray or
          Transfer and choose <b>Add shot</b>. Click the new target’s head before marking a transfer.
        </p>
        <p>
          Aligned means the crosshair was inside the ring. Positive height means you aimed high. A shot
          without a ring counts for timing only. Target movement can look like recoil.
        </p>
        <h4>Spray control and overcorrection</h4>
        <p>
          Open <b>Spray control</b> in Overview or <b>Replays → Duels</b>. Choose a spray by its start
          time. Each dot shows where the crosshair was relative to the head at a shot. The dashed ring
          has a radius of one r. Select a shot number to check that frame. Use <b>Next shot</b> or{' '}
          <b>Previous shot</b> by the video to step through the spray. Choose <b>My marks</b> to review a
          sequence you marked yourself.
        </p>
        <p>
          A spray needs at least four shots on one target, 40 to 250 ms apart. A possible overcorrection
          means two shots stayed outside the ring on one side, then two stayed on the opposite side after
          crossing near the head. A low crosshair can be normal while managing recoil. Check visible
          impacts and player movement before changing how far you pull down.
        </p>
        <p>
          Missing head markers and sudden tracking jumps break the path. The explanation uses the longest
          stretch with at least four consecutive measurements. Mark a transfer when you change targets
          and click the new head on each following shot. Spray feedback leaves your sensitivity
          recommendation unchanged.
        </p>
        <h4>Find a moment again</h4>
        <p>
          Pause on the result and choose <b>Mark whiff</b> or <b>Mark kill</b>. Fast kills took{' '}
          {FAST_KILL_MS} ms or less from the marked first bullet. Drift spikes flag a sustained increase
          in the gap between the crosshair and head. Select a filter to jump to those frames.
        </p>
        <h4>Compare movement</h4>
        <p>
          Choose <b>Movement</b> to tag a duel or correct an estimate. Screen travel can come from either
          player. Confirm holds and peeks by watching the clip and tag crouch sprays yourself. Select
          <b> Confirmed only</b> to hide estimates. Open a row to revisit its timestamps.
        </p>
        <h4>Compare angles</h4>
        <p>
          Tag Swing when you cleared an angle or Hold when you waited for a peek. Under{' '}
          <b>Reaction time</b>, mark the enemy’s first appearance and your first aim movement to override
          the estimate. The table shows the median and the 90th percentile (p90) for each group.
        </p>
        <p>
          Tag the terrain to compare starting aim height on stairs, ramps or other elevation changes.
          Select a heatmap count to cycle through the matching starts. Blind spots show where you
          repeatedly took longer to flick a similar distance.
        </p>
      </>
    ),
  },
  {
    label: 'Aim metrics',
    title: 'What the numbers measure',
    body: (
      <>
        <p>
          A flick ends at the first stop or reversal near a target. Landing near the estimated head
          counts as accurate. Passing it is an overflick. Stopping short is an underflick.
        </p>
        <h4>Session score</h4>
        <p>
          Open <b>See breakdown</b> in Overview. Accuracy contributes up to 50 points, control 20, speed
          15 and timing consistency 15 when all four are measured. Control needs a recorded path. Timing
          consistency needs at least two flicks. Measured factors share the remaining points.
        </p>
        <p>
          The comparison uses the last earlier recording with the same mode, sensitivity, DPI,
          resolution, polling rate, scan quality and outline color. Both clips need 15 included flicks.
          Different drills can still affect the score.
        </p>
        <h4>Timing and motion</h4>
        <p>
          Reaction time estimates the delay between a target appearing and movement starting, when both
          are visible. Flick time runs from the start of that movement to landing. Smoothness measures
          how directly you got there.
        </p>
        <p>
          Head height error is the initial vertical gap as a percentage of screen height. Tracking,
          shakiness and corrections describe the next 350 ms after landing, or less if the target
          disappears.
        </p>
        <h4>Where estimates can go wrong</h4>
        <p>
          Moving targets, recoil and cover can shift the ring. Video alone can’t separate your mouse
          movement from enemy movement or confirm that a shot hit.
        </p>
      </>
    ),
  },
  {
    label: 'Warm-up and progress',
    title: 'How warmed up did you feel?',
    body: (
      <>
        <p>
          Give each clip an optional rating from 1 to 10. Use 1 for a cold start and 10 for fully warmed
          up. Rate how ready you felt when you played, even if the score surprises you. You can rate each
          recording separately in a batch.
        </p>
        <p>
          To change a rating later, open <b>History</b> and choose <b>Edit</b> beside the recording. Your
          rating leaves the score unchanged. The optimizer may ask you to retest after a cold start. Open{' '}
          <b>Clip details</b> to enter warm-up minutes and time already played.
        </p>
        <h4>Find a recording in History</h4>
        <p>
          Search by file name, map or agent. Narrow the list by mode or sensitivity and sort by recording
          date to find an older session. Choose <b>Needs review</b> under <b>Show</b> to resume checking
          flagged flicks. Filters only affect this list. The backup and CSV export still include every
          session.
        </p>
        <h4>Read the overview</h4>
        <p>
          Expand a row in <b>Aim breakdown</b> for the definition. Open{' '}
          <b>Session trend, distance and fatigue</b>
          to compare the first and last parts of the clip. A drop can also mean the targets got harder.
        </p>
        <p>
          Under <b>Optimizer → Warm-up and fatigue</b>, compare recordings with the same setup. Choose{' '}
          <b>Warm-up duration</b> to see which length to retest. Only categories you recorded in clips
          with at least 15 included flicks appear here.
        </p>
        <h4>Aim fingerprint</h4>
        <p>
          In Progress, choose a recording to set the comparison criteria. Drag the start and end sliders
          or choose <b>Compare halves</b>. Select a skill to compare the highlighted runs with the
          previous runs. Tag pressure in Duels to see that split. Spray alignment uses your marked sprays
          when available and keeps ammo estimates separate.
        </p>
        <h4>After a sensitivity change</h4>
        <p>
          Progress compares the first full run after a switch with up to five full runs at the previous
          setting. A baseline requires at least two runs with 15 or more flicks each and 40 total. Two
          consecutive full runs within three points of the baseline or higher count as a return to that
          level. Your opponents and warm-up may also have changed.
        </p>
        <h4>Player report</h4>
        <p>
          Choose <b>Create report</b> in Progress. The PNG covers all matching runs at the selected
          sensitivity. Choose the sections to include and review the preview before downloading. A
          display name, settings and a replay frame are optional. Optisense leaves the file on this
          device.
        </p>
        <h4>Compare similar sessions</h4>
        <p>
          In <b>Progress</b>, compare accuracy by warm-up rating. Try the same drill on several days
          before drawing conclusions. One good run at 8/10 tells you little about how a longer warm-up
          will affect your next match.
        </p>
        <p>
          The chart follows your recordings in play order. Hollow points have fewer than ten flicks. A
          late drop in both score and control can be a sign of fatigue. Take a break before testing a
          different sensitivity.
        </p>
      </>
    ),
  },
  {
    label: 'Review and practice',
    title: 'Compare two attempts',
    body: (
      <>
        <p>
          Open <b>Replays → Library</b> to search by recording, map, agent, sensitivity or review label.
          Select two flicks to compare their first stops in slow motion. <b>Compare before and after</b>{' '}
          finds similar flicks at different sensitivities. Reattach the recordings after restarting.
        </p>
        <h4>Flick practice</h4>
        <p>
          In <b>Practice</b>, choose a direction or keep all directions, then select{' '}
          <b>Practice these flicks</b>. Click the center cross and then the target. Repeat ten times.
          Each target uses a measured starting angle from the clip. Misses come first. If the clip has no
          usable starts, open Replays and mark both ends of a flick.
        </p>
        <p>
          Pick a rep to see where your click landed. <b>Review original</b> opens the recorded flick.{' '}
          <b>Retry misses</b> repeats just the missed targets. <b>Repeat all</b> compares full rounds in
          this window with the same input and field size. Click time runs from the center press to the
          next press in the field.
        </p>
        <p>
          The trainer scales distances for your screen and uses your regular pointer. Only your
          recordings count toward sensitivity recommendations.
        </p>
        <h4>Timed warm-up</h4>
        <p>
          The routine looks for repeated issues in at least five tries per skill. Up to three earlier
          clips with the same settings help choose which drills come first. Select a skill below the
          timer to check the examples in Replays.
        </p>
        <p>
          In Practice, choose 5, 10, 15 or 30 minutes. Start the timer or tick the first drill to set
          your baseline. Save the last fifth for a new recording. The warm-up check uses the first new
          matching clip with at least five included flicks, recorded and imported after you started. Keep
          sensitivity and setup the same.
        </p>
        <p>
          Once you have two recordings, select a day on the <b>Progress</b> calendar to open that day’s
          clips. Use <b>Create report</b> for a shareable image. Check the preview before sharing.
        </p>
        <p>
          Open <b>Tools → Detector benchmark</b> to run the detector on the labeled match and a scripted
          drill. Both run locally and stay out of History. Tools also has a mousepad check and replay
          crosshair settings. {__WEB__ && 'Check offline availability there before disconnecting.'}
        </p>
      </>
    ),
  },
  {
    label: 'Sensitivity tests',
    title: 'When to try a different setting',
    body: (
      <>
        <p>
          To check for overshooting or stopping short, collect at least 30 comparable flicks with at
          least eight in each horizontal direction. If you keep going past the target on both sides, try
          the lower sensitivity shown in Overview. You change the setting in Valorant yourself.
        </p>
        <h4>Why this recommendation?</h4>
        <p>
          In Optimizer, expand the explanation above the sensitivity curve. See which recordings match
          your setup, why a clip was left out and how the evidence affects confidence. Use
          <b> Check impact</b> to see what would happen without one of the other clips. This leaves
          History unchanged. Confidence is an evidence score out of 100. It can’t predict your chance of
          improving. If the difference between two settings is smaller than your usual variation, repeat
          the drill. Cold starts or a drop in control can also make a setting look worse than it is.
        </p>
        <h4>Run a guided test</h4>
        <p>
          In <b>Optimizer</b>, enter a second sensitivity and choose <b>Start test</b>. Follow the
          suggested order over four runs with at least {RUN_FLICKS} included flicks each. Repeat the same
          drill and rest between runs.
        </p>
        <p>
          Keep mode, DPI, resolution, polling rate, outline color and scan quality the same. The balanced
          score uses 50% accuracy, 20% control, 15% speed and 15% timing consistency.
          <b> Training priority</b> changes how tests rank settings. Your session scores stay balanced.
        </p>
        <p>
          Stability measures how similar your test scores were. A setting can be stable and still miss
          often. <b>Lock sensitivity</b> pauses recommendations and guided tests on this device until you
          unlock. It leaves your game settings alone.
        </p>
        <h4>Read the sensitivity curve</h4>
        <p>
          A solid dot means two or more runs with at least 15 flicks each and 40 in total. Daily
          consistency compares average scores across local recording days. One unusually poor run or
          frequent switches can prompt a repeat. The optimizer also checks whether a lead holds for
          comparable movements. Tag movements in Duels, or use footage with visible flick starts to
          compare target distances. The optimizer also checks how often each setting faced horizontal and
          vertical flicks.
        </p>
        <p>
          Three nearby repeated settings can unlock estimates between them. Move the slider to
          interpolate a score, accuracy, smoothness or flick time. The gray band reflects run variation
          and how far the middle test falls from a straight line between its neighbors. Only measured
          results inform the supported range and recommendations.
        </p>
        <h4>Sensitivity by situation</h4>
        <p>
          Open a row to compare scores for the same type of fight. Tag holds, swings and transfers in
          Duels. Apparent head size gives a rough near or far grouping. Each setting needs two full runs
          with 40 matching flicks in total before the optimizer suggests a setting for that drill.
          Compare it with the overall result before switching.
        </p>
        <h4>Mousepad fit</h4>
        <p>
          In Tools, enter the usable width and your comfortable one-way reach. Compare the travel needed
          for a turn with your measured scores. Check how far you can swipe without lifting the mouse.
          Only sensitivity and DPI determine the calculated distance.
        </p>
        <h4>Reading your settings</h4>
        <p>
          Multiply mouse DPI by sensitivity to get eDPI. For example, 800 DPI at 0.320 gives 256 eDPI.
          The cm/360 value tells you how far to move your mouse for one full turn in Valorant.
        </p>
      </>
    ),
  },
  {
    label: 'Troubleshooting',
    title: 'If the scan needs another try',
    body: (
      <>
        <h4>The file won’t open</h4>
        <p>
          Use a current desktop version of Chrome or Edge. Wait for your recorder to finish saving. If
          the codec is unsupported, export an H.264 MP4 or VP9 WebM.
        </p>
        <h4>No enemies detected</h4>
        <p>
          Choose a preview frame where you can see a player. If the ring is missing, match the enemy
          outline color to your game, then check ignored areas. For yellow outlines, look for a frame
          away from muzzle flashes or smoke. A clear preview can still miss a flick if the camera moves
          too slowly or a target is behind cover.
        </p>
        <h4>No flicks found</h4>
        <p>
          Check your enemy outline color and ignored areas. Try Balanced or Full on a short, uncut
          recording with clear targets. If frames are too far apart, record again at 30 fps or higher. A
          higher scan quality can’t recover missing video frames.
        </p>
        <h4>The recording is already in History</h4>
        <p>
          Choose <b>Open saved results</b> to reattach the file without rescanning. Use <b>Edit</b> to
          correct the saved settings. To change the outline color, ignored areas or scan quality, choose
          the original file and run analysis again. Back up first. A successful rescan clears your manual
          fixes, exclusions and duel annotations.
        </p>
        <h4>Replays or Duels asks for the file again</h4>
        <p>
          Reselect the original video after restarting. You can still exclude or restore a flick without
          the file. Rescan older clips that only show a marker at landing.
        </p>
      </>
    ),
  },
  {
    label: 'Privacy and notices',
    title: 'What stays on your device',
    body: (
      <>
        <p>
          Optisense analyzes recordings locally and never uploads them. Settings, filenames, partial file
          fingerprints, ratings, detection logs, labels, duel annotations, outline and HUD patterns and
          results are saved {__WEB__ ? 'in this browser' : 'on this device'}.
        </p>
        {hasAccounts && (
          <p>
            When you sign in, Google Firebase also stores this history for your account. Signing out
            removes the account’s history from this browser. Deleting the account removes it everywhere.
          </p>
        )}
        <h4>Save a copy</h4>
        <p>
          In <b>History</b>, choose <b>Back up</b> before clearing browser data or moving to another
          computer. Keep the original recordings separately. Deleting an analysis leaves your video
          untouched.
        </p>
        <h4>Game compatibility</h4>
        <p>
          Optisense works after a match. It never connects to your game or provides live assistance. Riot
          approval and Vanguard compatibility are unverified.
        </p>
        <details className="licenses">
          <summary>Third-party notices</summary>
          <pre>{licenses}</pre>
        </details>
      </>
    ),
  },
]

const entries = guideIndex(topics)

export function Guide({ close }: { close: () => void }) {
  const [index, select] = useState(0)
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<number>()
  const search = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const topic = topics[index]
  const searching = !!query.trim() && target === undefined
  const results = searching ? guideResults(entries, query) : []
  function jump(which: number, paragraph?: number) {
    select(which)
    setTarget(paragraph)
    if (paragraph === undefined) setQuery('')
  }
  function clear() {
    setQuery('')
    setTarget(undefined)
    search.current?.focus()
  }
  useLayoutEffect(() => {
    if (target === undefined || !panel.current) return
    // The heading is the first child, then the indexed topic blocks.
    const point = panel.current.children[target + 1] as HTMLElement | undefined
    if (!point) return
    point.classList.add('guideHit')
    panel.current.focus({ preventScroll: true })
    panel.current.scrollTop = Math.max(0, point.offsetTop - 68)
    return () => point.classList.remove('guideHit')
  }, [target, index])
  useLayoutEffect(() => {
    const id = requestAnimationFrame(() => search.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [])
  function move(e: KeyboardEvent<HTMLButtonElement>) {
    const last = topics.length - 1
    const next = {
      ArrowUp: index === 0 ? last : index - 1,
      ArrowDown: index === last ? 0 : index + 1,
      Home: 0,
      End: last,
    }[e.key]
    if (next === undefined) return
    e.preventDefault()
    jump(next)
    e.currentTarget.parentElement!.querySelectorAll('button')[next].focus()
  }
  return (
    <Modal title="How to use Optisense" close={close}>
      <div className="manualFind">
        <input
          aria-label="Search guide"
          type="search"
          ref={search}
          value={query}
          placeholder="Search the guide"
          maxLength={100}
          onChange={(e) => {
            setQuery(e.target.value)
            setTarget(undefined)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.preventDefault()
              clear()
            }
            if (e.key === 'Enter' && results.length) {
              e.preventDefault()
              jump(results[0].topic, results[0].paragraph)
            }
          }}
        />
        {target !== undefined ? (
          <button
            className="link"
            onClick={() => {
              setTarget(undefined)
              search.current?.focus()
            }}
          >
            All matches
          </button>
        ) : query ? (
          <button className="link" onClick={clear}>
            Clear search
          </button>
        ) : (
          <small>
            Press <kbd>?</kbd> to open this guide
          </small>
        )}
      </div>
      <div className="manual">
        {searching ? (
          <div className="guideMatches" key={query}>
            <p role="status">
              {results.length
                ? results.length + (results.length === 1 ? ' section' : ' sections')
                : 'No matches. Try a shorter search or browse the topics.'}
            </p>
            {results.map(({ topic: i, section, paragraph, text }) => (
              <button key={i + '/' + paragraph} type="button" onClick={() => jump(i, paragraph)}>
                <small>{topics[i].label}</small>
                <strong>{section}</strong>
                <span>{text}</span>
              </button>
            ))}
          </div>
        ) : (
          <>
            <div role="tablist" aria-label="Guide topics" aria-orientation="vertical">
              {topics.map(({ label }, i) => (
                <button
                  key={label}
                  role="tab"
                  aria-selected={i === index}
                  aria-controls="manual-topic"
                  tabIndex={i === index ? 0 : -1}
                  onKeyDown={move}
                  onClick={() => jump(i)}
                >
                  {label}
                </button>
              ))}
            </div>
            <select
              aria-label="Guide topic"
              value={index}
              onChange={(e) => jump(Number(e.target.value))}
            >
              {topics.map(({ label }, i) => (
                <option key={label} value={i}>
                  {label}
                </option>
              ))}
            </select>
            <div
              ref={panel}
              role="tabpanel"
              aria-label={topic.label}
              id="manual-topic"
              tabIndex={0}
              key={index}
            >
              <h3>{topic.title}</h3>
              {topic.body}
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
