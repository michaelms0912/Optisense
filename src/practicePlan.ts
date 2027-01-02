import { labels, playedAt } from './data'
import { flickStart } from './fixes'
import { timingChecks } from './aimHistory'
import { included, matched } from './optimizer'
import type { AimEvent, Session } from './types'

type Observation = { event: AimEvent; value: number; detail: string; group?: string; median?: number }
type Focus = { affected: number; tries: number }
type Drill = { name: string; minutes: number; how: string; evidence?: string }
export type Skill = {
  name: string
  measure: string
  drill: Drill
  count: number
  score: number | null
  examples: Observation[]
  focus?: Focus
}

export const minimum = 5
const percent = (value: boolean) => (value ? 100 : 0)

function skill(name: string, measure: string, drill: Drill, observations: Observation[]): Skill {
  const count = observations.length
  const score = count ? Math.round(observations.reduce((sum, r) => sum + r.value, 0) / count) : null
  // The score covers every observation. Show the stops behind the drill
  // first, so a player can verify its specific cue in Replays.
  const advice = drillFocus(name, drill, observations)
  const examples = (advice?.related ?? observations.filter((r) => r.value < 100))
    .sort((a, b) => a.value - b.value)
    .slice(0, 4)
  return { name, measure, drill: advice?.drill ?? drill, count, score, examples, focus: advice?.focus }
}

/** A missing measurement contributes neither a pass nor a failure. Group timing by
 * distance so that an entire clip of wider flicks need not look inconsistent. */
export function aimFingerprint(session: Session) {
  const clip = included(session)
  const { events, width, height } = clip
  const horizontal: Observation[] = [],
    vertical: Observation[] = []
  for (const event of events) {
    const start = flickStart(event)
    if (!start) continue
    const dx = (start.x - 0.5) * width
    const dy = (start.y - 0.5) * height
    if (!dx && !dy) continue
    const across = Math.abs(dx) >= Math.abs(dy)
    const direction = across ? (dx > 0 ? 'Right' : 'Left') : dy > 0 ? 'Down' : 'Up'
    const group = across ? horizontal : vertical
    group.push({
      event,
      value: percent(event.outcome === 'accurate'),
      group: direction.toLowerCase(),
      detail: direction + ' · ' + labels[event.outcome],
    })
  }

  const timing = timingChecks(clip).map(({ event, label, median, consistent }) => ({
    event,
    value: percent(consistent),
    group: label.toLowerCase(),
    median,
    detail: label + ' · ' + event.flickMs + ' ms vs ' + median + ' ms',
  }))

  return [
    skill(
      'Horizontal flicks',
      'First stops on target when the horizontal gap was at least as large as the vertical gap.',
      {
        name: 'Level transfers',
        minutes: 3,
        how: 'Alternate between two bots at the same height. Pause on each head. Widen the gap after five clean stops.',
      },
      horizontal,
    ),
    skill(
      'Vertical flicks',
      'First stops on target when the vertical gap was larger than the horizontal gap.',
      {
        name: 'Height changes',
        minutes: 3,
        how: 'Alternate between a low mark and a higher head. Check whether you stop above or below the target.',
      },
      vertical,
    ),
    skill(
      'Micro-adjustments',
      'Flicks with at most one correction in the first 350 ms after landing. Target motion can add corrections.',
      {
        name: 'One correction',
        minutes: 2,
        how: 'Flick between two nearby bots. Allow one small correction. Slow down if you reverse twice.',
      },
      events.flatMap((event) =>
        event.corrections === null
          ? []
          : [
              {
                event,
                value: percent(event.corrections <= 1),
                detail: event.corrections + (event.corrections === 1 ? ' correction' : ' corrections'),
              },
            ],
      ),
    ),
    skill(
      'Tracking',
      'Average share of frames on target per flick, from landing through the next 350 ms or until the track ends.',
      {
        name: 'Follow a strafe',
        minutes: 3,
        how: 'Follow a moving bot through a full strafe. Keep your crosshair at head height as it turns.',
      },
      events.flatMap((event) =>
        event.tracking === null
          ? []
          : [{ event, value: event.tracking, detail: event.tracking + '% on target' }],
      ),
    ),
    skill(
      'Crosshair placement',
      'Flicks that started within 2% of the screen height above or below the target head.',
      {
        name: 'Pre-aim a corner',
        minutes: 2,
        how: 'Line up with a bot’s head. Step behind cover and peek again. Check your height before adjusting.',
      },
      events.map((event) => ({
        event,
        value: percent(event.placement <= 2),
        detail: event.placement.toFixed(1) + '% height gap',
      })),
    ),
    skill(
      'Timing consistency',
      'Flick times within 20% of the median for their distance. Short, medium and wide flicks each need five starts to count.',
      {
        name: 'Even tempo',
        minutes: 2,
        how: 'Repeat the same flick between two targets ten times. Keep the pace steady and check your first stop.',
      },
      timing,
    ),
  ]
}

/** Practice thresholds are cues for choosing a drill, not changes to the
 * displayed scores. A single unusual stop cannot trigger a routine. */
const repeated = (affected: number, tries: number) =>
  tries >= minimum && affected >= 2 && affected / tries >= 0.2

function drillFocus(name: string, drill: Drill, observations: Observation[]) {
  // A missed first stop contributes off-target frames even if the rest of
  // the follow-up was steady. Only assess follow-through after a clean stop.
  const tracking = name === 'Tracking'
  const attempts = tracking ? observations.filter((r) => r.event.outcome === 'accurate') : observations
  const issues = attempts.filter((r) => (tracking ? r.value <= 80 : !r.value))
  const affected = issues.length,
    tries = attempts.length
  if (!repeated(affected, tries)) return
  const result = (evidence: string, how = drill.how, related = issues) => ({
    focus: { affected, tries },
    drill: { ...drill, evidence, how },
    related,
  })
  const count = affected + ' of ' + tries
  if (tracking)
    return result(
      count + ' clean stops held for 80% of frames or less',
      'Land on a moving bot and stay with it until it turns. Try five passes. Slow down if you lose the head just after landing.',
    )
  if (name === 'Micro-adjustments')
    return result(
      count + ' took multiple corrections',
      'Take five shots at nearby stationary targets. Pause after each stop. Aim for four with at most one small correction.',
    )
  if (name === 'Crosshair placement') {
    // Placement itself is unsigned. A measured start is needed to tell the
    // player to raise or lower their crosshair, even on a manually edited clip.
    const heights = issues.map(({ event }) => flickStart(event)?.y)
    const low = issues.filter((_, i) => (heights[i] ?? 0.5) < 0.48)
    const high = issues.filter((_, i) => (heights[i] ?? 0.5) > 0.52)
    const side = low.length > high.length ? low : high
    if (side.length >= (affected * 2) / 3)
      return result(
        'Started ' + (side === low ? 'low' : 'high') + ' on ' + side.length + ' of ' + tries,
        (side === low ? 'Raise' : 'Lower') +
          ' your starting point to head height. Peek the same corner five times. Check your height before correcting.',
        side,
      )
    return result(count + ' started off head level')
  }

  // Narrow down to a direction or distance only when it qualifies on its own.
  const [group] = Array.from(new Set(issues.map((r) => r.group)))
    .map((key) => ({
      key,
      misses: issues.filter((r) => r.group === key),
      total: attempts.filter((r) => r.group === key).length,
    }))
    .filter((g) => repeated(g.misses.length, g.total))
    .sort((a, b) => b.misses.length - a.misses.length || a.total - b.total)
  if (name === 'Timing consistency') {
    if (!group) return result(count + ' outside your usual tempo')
    return result(
      group.misses.length + ' of ' + group.total + ' ' + group.key + ' flicks outside your usual tempo',
      'Repeat five ' +
        group.key +
        ' flicks at a fixed distance. Try to stay close to your ' +
        group.misses[0].median +
        ' ms median without rushing the first stop.',
      group.misses,
    )
  }
  if (!group) return result(count + ' missed the first stop')
  const over = group.misses.filter((r) => r.event.outcome === 'over').length
  const under = group.misses.length - over
  if (Math.max(over, under) < (group.misses.length * 2) / 3)
    return result(
      group.misses.length + ' of ' + group.total + ' ' + group.key + ' flicks missed',
      drill.how,
      group.misses,
    )
  return result(
    Math.max(over, under) +
      ' of ' +
      group.total +
      ' ' +
      group.key +
      ' flicks ' +
      (over > under ? 'went long' : 'stopped short'),
    'Flick ' +
      group.key +
      ' from the same starting point. ' +
      (over > under ? 'Start braking earlier.' : 'Carry the motion all the way to the head.') +
      ' Aim for four clean stops in five tries.',
    group.misses.filter((r) => r.event.outcome === (over > under ? 'over' : 'under')),
  )
}

export function practicePlan(skills: Skill[], prior: Skill[][] = []) {
  return (
    skills
      .flatMap((skill) => {
        const focus = skill.focus
        if (!focus) return []
        const repeats = prior.filter((clip) => clip.some((s) => s.name === skill.name && s.focus)).length
        const drill =
          repeats < 2
            ? skill.drill
            : {
                ...skill.drill,
                evidence:
                  skill.drill.evidence + ' · This skill also came up in ' + repeats + ' earlier clips',
              }
        return [
          {
            skill: { ...skill, drill },
            frequent: Number(focus.affected * 2 >= focus.tries),
            recurring: Number(repeats >= 2),
            tracking: Number(skill.name === 'Tracking'),
            weight: focus.affected / (focus.tries + minimum),
          },
        ]
      })
      // Current frequent issues come first. A recurring skill beats an isolated
      // one in the same band. Keep tracking behind direct results rather than
      // comparing frame retention with hit rates. Discount small samples.
      .sort(
        (a, b) =>
          b.frequent - a.frequent ||
          b.recurring - a.recurring ||
          a.tracking - b.tracking ||
          b.weight - a.weight,
      )
      .slice(0, 2)
      .map((entry) => entry.skill)
  )
}

export function personalizedPlan(session: Session, history: Session[], skills: Skill[]) {
  if (session.demo || session.reviewOnly || !skills.some((skill) => skill.focus))
    return practicePlan(skills)
  // A later import, including a retest, must not change a running routine.
  const prior = matched(session, history)
    .filter(
      (clip) =>
        clip.sensitivity === session.sensitivity &&
        clip.events.length >= minimum &&
        clip.date < session.date &&
        playedAt(clip) < playedAt(session),
    )
    .sort((a, b) => playedAt(b) - playedAt(a) || b.date - a.date || a.id.localeCompare(b.id))
    .slice(0, 3)
    .map(aimFingerprint)
  return practicePlan(skills, prior)
}
