# First session usability test

Run this once per person with five Valorant players who have never used Optisense. Allow about ten minutes each. [Download the practice recording](https://raw.githubusercontent.com/michaelms0912/Optisense/main/tests/drill.mp4) and the [blank worksheet](usability.csv). Use the same recording for everyone so different matches cannot change the task. This scripted drill tests the interface. Use separately labeled match footage for detector accuracy.

## Before each session

Open [the home page](https://michaelms0912.github.io/Optisense/) in a fresh Chrome or Edge profile on a computer. Use an empty profile for each participant so nobody has to clear their own history. Put the recording in Downloads. Let the player use their usual mouse or keyboard. Record an anonymous participant number and screen size. Ask permission before taking notes and skip personal details.

## Read this aloud

> We're testing the site. If something is confusing, please say what you expected. You can stop at any time. Imagine you just played this round. Use the recording in Downloads to decide what sensitivity you’d play next. Tell me when you’ve decided and show me what led you there.

Give the player this setup on a separate slip. Leave the moderator notes out of sight.

| Setting | Value |
| --- | --- |
| Recording | drill.mp4 |
| Mode | Deathmatch |
| Sensitivity | 0.320 |
| DPI | 800 |
| Resolution | 1920 × 1080 |
| Polling | 1000 Hz |
| Outline | Red |
| Analysis quality | Balanced |

## Observe before helping

Start a timer when they see the home page. Record the first action, any pause over five seconds, and each place the player backtracks. Time the scan separately. Start the decision timer when the results appear. Stop when they state a setting and show their reason. Write down their exact words. Give no hints during the first attempt. If they get stuck, ask “What were you expecting here?” Mark any answer after a hint as assisted.

After their decision, ask one question at a time.

- What do you think that confidence score tells you?
- Can you show me where one flick went past the target? How would you check the head marker?
- What would you do before committing to a change in Valorant?

## Moderator key

In a fresh profile the Balanced drill should give 36 flicks, with 13 long and 3 short. The suggestion is to **test 0.296**, down from 0.320. The confidence score of 30/100 reflects limited evidence from one recording. It says nothing about hit percentage. An informed player may reasonably decide to keep 0.320 while collecting evidence. Count that as a success if they identify the suggested test and can explain it.

For the replay task, look for a player who can find an overflick, move through the stop and compare the ring with the visible target. For the last question, look for a repeatable comparison at both settings. Optisense never changes the game setting itself.

## Decide what to revise

Count how many of the five identified the suggestion unaided and how many understood it as a test. Report decision time separately from processing time. Fix any issue that produces a wrong setting or loses a recording first. Then revisit the first point where two or more players hesitated. Test the revised wording or layout with new players using the same task.
