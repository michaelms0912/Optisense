import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { preciseClock } from './data'
import {
  angleMap,
  angleNames,
  driftSpike,
  estimatedShots,
  FAST_KILL_MS,
  heightNames,
  markedHead,
  reactions,
  shotError,
  shotHead,
  shotStats,
  startHead,
  ttk,
} from './duelLogic'
import { spraySets, type Spray } from './spray'
import { SprayReview, SprayNavigator } from './sprayReview'
import { MovementReview } from './movementReview'
import { readMovement } from './movement'
import { explainDuel } from './duelReview'
import { DuelPlayer } from './duelPlayer'
import {
  engagements,
  movements,
  terrains,
  shotTypes,
  type Duel,
  type HeadSample,
  type ReviewTarget,
  type Session,
  type Shot,
} from './types'
import './duels.css'

const filters = ['All', 'Whiffs', 'Fast kills', 'Drift spikes'] as const
type Filter = (typeof filters)[number]
const help: Record<Filter, string> = {
  All: 'Select a time to review the target.',
  Whiffs: 'Pause on a missed duel and mark it as a whiff.',
  'Fast kills': 'Mark a first bullet and a kill within ' + FAST_KILL_MS + ' ms of each other.',
  'Drift spikes': 'The ring moved over 1.5 head radii farther from center after landing.',
}

function indexDuels(events: ReviewTarget[], aspect: number) {
  const moments = events.map((event, index) => {
    const spike = driftSpike(event, aspect)
    const end = event.duel?.end
    const ms = ttk(event.duel)
    const times: Partial<Record<Filter, number>> = { All: event.time }
    if (end?.kind === 'Whiff') times.Whiffs = end.time
    if (end && ms !== undefined && ms <= FAST_KILL_MS) times['Fast kills'] = end.time
    if (spike) times['Drift spikes'] = spike.time
    return { event, index, spike, times, ms }
  })
  const group = (key: Filter) =>
    moments.filter((m) => m.times[key] !== undefined).sort((a, b) => a.times[key]! - b.times[key]!)
  return {
    All: moments,
    Whiffs: group('Whiffs'),
    'Fast kills': group('Fast kills'),
    'Drift spikes': group('Drift spikes'),
  }
}

type Moment = ReturnType<typeof indexDuels>['All'][number]
type Jump = (moment: Moment, time: number, mark?: HeadSample, spray?: Spray) => void

function Queue({
  groups,
  selected,
  jump,
  seeSprays,
}: {
  seeSprays?: () => void
  groups: ReturnType<typeof indexDuels>
  selected: Moment
  jump: Jump
}) {
  const [filter, setFilter] = useState<Filter>('All')
  const [page, setPage] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const rows = groups[filter]
  const size = 40
  const lastPage = Math.max(0, Math.ceil(rows.length / size) - 1)
  const current = Math.min(lastPage, page)
  function changePage(n: number) {
    setPage(n)
    list.current?.scrollTo(0, 0)
  }

  return (
    <aside className="duelQueue">
      <h2>Clip index</h2>
      {seeSprays && (
        <button className="link duelSprayLink" onClick={seeSprays}>
          Review spray control <span aria-hidden>↓</span>
        </button>
      )}
      <div className="duelFilters">
        {filters.map((name) => (
          <button
            key={name}
            aria-pressed={filter === name}
            onClick={() => {
              setFilter(name)
              changePage(0)
              const first = groups[name][0]
              if (first) jump(first, first.times[name]!)
            }}
          >
            {name} <span>{groups[name].length}</span>
          </button>
        ))}
      </div>
      <p>{help[filter]}</p>
      <div ref={list} className="duelList">
        {!rows.length && <p>No {filter.toLowerCase()} in this clip.</p>}
        {rows.slice(current * size, (current + 1) * size).map((row) => {
          const { event, spike, ms, index, times } = row
          const { engagement, terrain, end } = event.duel ?? {}
          return (
            <button
              key={index}
              aria-current={selected.index === index ? 'true' : undefined}
              onClick={() => jump(row, times[filter]!)}
            >
              <span className="duelTime">{preciseClock(times[filter]!)}</span>
              <span>
                {filter === 'Drift spikes'
                  ? 'Drift spike'
                  : (end?.kind ?? ('flickMs' in event ? 'Flick' : 'Encounter'))}
                <small>
                  {[engagement, terrain].filter(Boolean).join(' · ') ||
                    ('flickMs' in event
                      ? event.direction + ' · ' + event.flickMs + ' ms'
                      : 'Near crosshair')}
                </small>
              </span>
              {ms !== undefined && filter !== 'Drift spikes' ? (
                <b>{ms} ms</b>
              ) : spike ? (
                <b>+{spike.rise.toFixed(1)} r</b>
              ) : null}
            </button>
          )
        })}
      </div>
      {lastPage > 0 && (
        <div className="duelPages">
          <button className="link" disabled={!current} onClick={() => changePage(current - 1)}>
            Previous
          </button>
          {current + 1} / {lastPage + 1}
          <button
            className="link"
            disabled={current === lastPage}
            onClick={() => changePage(current + 1)}
          >
            Next
          </button>
        </div>
      )}
    </aside>
  )
}

function Notes({
  aspect,
  row,
  ready,
  time,
  mark,
  change,
  jump,
  cues,
}: {
  cues: number[]
  aspect: number
  row: Moment
  ready: boolean
  time: number
  mark?: HeadSample
  change: (duel: Duel) => void
  jump: Jump
}) {
  const { event, index, spike, ms } = row
  const duel = event.duel ?? {}
  const movement = readMovement(event, aspect)
  const { shots = [], end, appeared, responded } = duel
  const [kind, setKind] = useState<Shot['kind']>('Burst')
  const [error, setError] = useState('')
  const manual = mark && Math.abs(mark.time - time) < 0.001 ? mark : undefined
  const hasHead = manual || ((!shots.length || kind !== 'Transfer') && shotHead(event, time))
  function update(patch: Partial<Duel>) {
    setError('')
    change({ ...duel, ...patch })
  }
  function addShot() {
    const shot: Shot = {
      time,
      kind: shots.length ? kind : 'First bullet',
      ...(manual && { head: manual }),
    }
    const reason = shotError(duel, shot)
    if (reason) return setError(reason)
    update({ shots: [...shots, shot].sort((a, b) => a.time - b.time) })
  }
  function finish(result: 'Whiff' | 'Kill') {
    if (shots.length && shots.at(-1)!.time > time)
      return setError('The result must be at or after the last shot.')
    update({ end: { kind: result, time } })
  }
  return (
    <div className="duelNotes">
      <div className="duelTags">
        <h2>Duel {index + 1}</h2>
        <select
          aria-label="Engagement"
          value={duel.engagement ?? ''}
          onChange={(e) => update({ engagement: (e.target.value as Duel['engagement']) || undefined })}
        >
          <option value="">Swing or hold?</option>
          {engagements.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <select
          aria-label="Terrain"
          value={duel.terrain ?? ''}
          onChange={(e) => update({ terrain: (e.target.value as Duel['terrain']) || undefined })}
        >
          <option value="">Terrain</option>
          {terrains.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <select
          aria-label="Movement"
          value={duel.movement ?? ''}
          onChange={(e) => update({ movement: (e.target.value as Duel['movement']) || undefined })}
        >
          <option value="">
            {duel.movement || movement.kind === 'Unclassified'
              ? 'Movement · Auto'
              : 'Auto · ' + movement.kind}
          </option>
          {[...movements, 'Unclassified'].map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <select
          aria-label="Duel pressure"
          value={duel.pressure ?? ''}
          onChange={(e) => update({ pressure: (e.target.value as Duel['pressure']) || undefined })}
        >
          <option value="">Pressure?</option>
          <option value="Normal">Normal</option>
          <option value="High">High pressure</option>
        </select>
      </div>
      <p className="movementReason">
        {movement.estimate && 'Estimate · '}
        {movement.reason}
      </p>
      {cues.length > 0 && (
        <div className="duelCues">
          <p>Possible shots from the ammo counter. Check each frame before marking it.</p>
          {cues.map((cue) => (
            <button key={cue} onClick={() => jump(row, cue)}>
              {preciseClock(cue)}
            </button>
          ))}
        </div>
      )}
      <div className="duelMarks">
        {shots.length > 0 && (
          <select
            aria-label="Follow-up type"
            value={kind}
            onChange={(e) => setKind(e.target.value as Shot['kind'])}
          >
            {shotTypes.slice(1).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
        <button disabled={!ready} className="btn primary" onClick={addShot}>
          {shots.length ? 'Add shot' : 'Mark first bullet'}
        </button>
        <button disabled={!ready} className="btn" onClick={() => finish('Kill')}>
          Mark kill
        </button>
        <button disabled={!ready} className="btn" onClick={() => finish('Whiff')}>
          Mark whiff
        </button>
      </div>
      <p aria-live="polite">
        {!ready
          ? 'Pause on a frame to mark it.'
          : !hasHead
            ? 'Click the current target’s head to score placement. Otherwise only the time is saved.'
            : 'Mark each shot on the frame it fires. Click the new target’s head for a transfer.'}
      </p>
      <details className="duelReaction">
        <summary>
          Reaction time ·{' '}
          {responded !== undefined && appeared !== undefined
            ? Math.round(1000 * (responded - appeared)) + ' ms marked'
            : 'reactionMs' in event && event.reactionMs !== null
              ? event.reactionMs + ' ms estimated'
              : 'Mark manually'}
        </summary>
        <p>
          Mark the first frame with a visible enemy, then the start of your aim movement. Your timing
          takes precedence in the reaction table.
        </p>
        <div className="duelMarks">
          <button
            className="btn"
            disabled={!ready}
            onClick={() => update({ appeared: time, responded: undefined })}
          >
            Mark appearance
          </button>
          <button
            className="btn"
            disabled={!ready || appeared === undefined || time < appeared}
            onClick={() => update({ responded: time })}
          >
            Mark response
          </button>
          {appeared !== undefined && (
            <button
              className="link"
              onClick={() => update({ appeared: undefined, responded: undefined })}
            >
              Clear timing
            </button>
          )}
        </div>
      </details>
      {error && (
        <p className="duelError" role="alert">
          {error}
        </p>
      )}
      <div className="duelPins">
        <button onClick={() => jump(row, event.time)}>
          {'flickMs' in event ? 'Landing' : 'Nearest frame'} <span>{preciseClock(event.time)}</span>
        </button>
        {appeared !== undefined && (
          <button onClick={() => jump(row, appeared)}>
            Appearance <span>{preciseClock(appeared)}</span>
          </button>
        )}
        {responded !== undefined && (
          <button onClick={() => jump(row, responded)}>
            Response <span>{preciseClock(responded)}</span>
          </button>
        )}
        {spike && (
          <button onClick={() => jump(row, spike.time)}>
            Drift +{spike.rise.toFixed(1)} r <span>{preciseClock(spike.time)}</span>
          </button>
        )}
        {shots.map((shot, i) => (
          <div key={shot.time}>
            <button onClick={() => jump(row, shot.time, shot.head)}>
              {shot.kind}
              <span>{preciseClock(shot.time)}</span>
              {!markedHead(event, shot) && ' · Time only'}
            </button>
            <button
              aria-label={'Remove ' + shot.kind + ' at ' + preciseClock(shot.time)}
              onClick={() => {
                if (i === 0 && shots.length > 1)
                  return setError('Remove the follow-up shots before removing the first bullet.')
                update({ shots: shots.filter((s) => s !== shot) })
              }}
            >
              ×
            </button>
          </div>
        ))}
        {end && (
          <div>
            <button onClick={() => jump(row, end.time)}>
              {end.kind} <span>{preciseClock(end.time)}</span>
              {ms !== undefined && ' · ' + ms + ' ms TTK'}
            </button>
            <button aria-label="Remove result" onClick={() => update({ end: undefined })}>
              ×
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

const duration = (n: number | null) => (n === null ? '—' : Math.round(n) + ' ms')

function Breakdowns({
  events,
  aspect,
  estimates,
}: {
  events: ReviewTarget[]
  aspect: number
  estimates: ReturnType<typeof estimatedShots>
}) {
  const [mode, setMode] = useState<'marks' | 'estimates'>()
  const automatic =
    estimates.length > 0 && (mode ? mode === 'estimates' : !events.some((e) => e.duel?.shots?.length))
  const shots = shotStats(automatic ? estimates : events, aspect)
  const missing = shots.reduce((n, s) => n + s.marked - s.measured, 0)
  return (
    <div className="duelStats">
      <section>
        <div className="duelTags">
          <h2>First bullet vs. spray</h2>
          {estimates.length > 0 && (
            <select
              aria-label="Shot data"
              value={automatic ? 'estimates' : 'marks'}
              onChange={(e) => setMode(e.target.value === 'marks' ? 'marks' : 'estimates')}
            >
              <option value="estimates">Ammo estimates</option>
              <option value="marks">My marks</option>
            </select>
          )}
        </div>
        <table>
          <thead>
            <tr>
              <th>Shot</th>
              <th>On head</th>
              <th>Aligned</th>
              <th>Height</th>
            </tr>
          </thead>
          <tbody>
            {shots
              .filter((s) => !automatic || s.kind !== 'Transfer')
              .map((s) => (
                <tr key={s.kind}>
                  <th>{s.kind}</th>
                  <td>
                    {s.aligned} / {s.measured}
                  </td>
                  <td>{s.accuracy === null ? '—' : s.accuracy + '%'}</td>
                  <td>
                    {s.height === null ? '—' : (s.height > 0 ? '+' : '') + s.height.toFixed(1) + ' r'}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
        {automatic && (
          <p>
            Estimated from ammo drops up to 250 ms apart. Two or three shots count as a burst, four or
            more as a spray. Mark transfers by hand.
          </p>
        )}
        {missing > 0 && <p>{missing} without a head marker excluded.</p>}
        <p>
          Height is the median offset in head radii (r). Positive means high. Compare later shots with
          your first bullet to check recoil control. Movement also shifts the ring.
        </p>
      </section>
      <section>
        <h2>Reaction time</h2>
        <table>
          <thead>
            <tr>
              <th>Angle</th>
              <th>Samples</th>
              <th>Median</th>
              <th>p90</th>
            </tr>
          </thead>
          <tbody>
            {[undefined, ...engagements].map((type) => {
              const r = reactions(events, type)
              return (
                <tr key={type ?? 'All'}>
                  <th>{type ?? 'All'}</th>
                  <td>{r.count}</td>
                  <td>{duration(r.median)}</td>
                  <td>{duration(r.p90)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <p>
          Tag a swing when you clear an angle or a hold when you wait for a peek. Only visible reaction
          starts count. The slowest 10% fall above p90.
        </p>
      </section>
    </div>
  )
}

function HeightMap({
  events,
  aspect,
  open,
}: {
  events: ReviewTarget[]
  aspect: number
  open: (event: ReviewTarget) => void
}) {
  const [terrain, setTerrain] = useState<Duel['terrain']>()
  const { cells, count, blindSpots } = angleMap(events, aspect, terrain)
  const max = Math.max(1, ...cells.flat().map((c) => c.length))
  const [last, setLast] = useState<number>()
  function review(group: ReviewTarget[]) {
    const next = group[(group.findIndex((e) => e.time === last) + 1) % group.length]
    setLast(next.time)
    open(next)
  }
  return (
    <section className="duelSpatial">
      <div className="duelGrid">
        <div className="duelTags">
          <h2>Head level by angle</h2>
          <select
            aria-label="Filter terrain"
            value={terrain ?? ''}
            onChange={(e) => setTerrain((e.target.value as Duel['terrain']) || undefined)}
          >
            <option value="">All terrain</option>
            {terrains.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </div>
        {count ? (
          <div className="duelHeat">
            <span />
            {angleNames.map((name) => (
              <span key={name}>{name}</span>
            ))}
            {cells.map((row, i) => (
              <div key={i}>
                <span>{heightNames[i]}</span>
                {row.map((group, j) => (
                  <button
                    key={j}
                    disabled={!group.length}
                    aria-label={angleNames[j] + ', ' + heightNames[i] + ', ' + group.length + ' starts'}
                    style={
                      group.length
                        ? {
                            background:
                              'color-mix(in srgb, var(--lime) ' +
                              (18 + (82 * group.length) / max) +
                              '%, #161617)',
                            color: group.length / max >= 0.4 ? '#080809' : 'white',
                          }
                        : undefined
                    }
                    onClick={() => review(group)}
                  >
                    {group.length || ''}
                  </button>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <p>
            {terrain
              ? 'Tag a duel with this terrain to see it here.'
              : 'No recorded starts in this clip.'}
          </p>
        )}
        <p>
          Rows show crosshair height in head radii at flick start or first sight of the target ({count}{' '}
          samples). Columns show the target’s position. Wide starts at 20% of screen width from center.
          Select a count to cycle through its frames.
        </p>
      </div>
      <div className="duelBlind">
        <h2>Blind spots</h2>
        {blindSpots.length ? (
          blindSpots.map(({ column, events }) => (
            <button key={column} onClick={() => review(events)}>
              {angleNames[column]} <span>{events.length} slow flicks ↗</span>
            </button>
          ))
        ) : (
          <p>No repeated delays here.</p>
        )}
        <p>
          A side is flagged after two flicks take at least 35 ms and 25% longer than the clip median for
          similar distances. Each distance needs five samples.
        </p>
      </div>
    </section>
  )
}

export function Duels({
  session,
  file,
  attach,
  revise,
  replay,
  startSpray,
}: {
  startSpray?: boolean
  session: Session
  file?: File
  attach: (file: File) => void
  revise: (session: Session) => void
  replay: () => void
}) {
  const flicks = useMemo(() => session.events.filter((e) => !e.ignored), [session.events])
  const events = useMemo(
    () => [...flicks, ...(session.encounters ?? [])].sort((a, b) => a.time - b.time),
    [flicks, session.encounters],
  )
  const aspect = (session.sourceWidth ?? session.width) / (session.sourceHeight ?? session.height)
  const groups = useMemo(() => indexDuels(events, aspect), [events, aspect])
  const [index, setIndex] = useState(0)
  const [seek, setSeek] = useState<{ time: number; spray?: Spray }>({ time: events[0]?.time ?? 0 })
  const [time, setTime] = useState(seek.time)
  const [ready, setReady] = useState(false)
  const [mark, setMark] = useState<HeadSample>()
  // The sample shows one target at a time. Follow the displayed frame without
  // seeking again. Keep this stable when the user selects a new index.
  const followTrack = useCallback(
    (time: number) => {
      const next = events.findIndex((event) => shotHead(event, time))
      if (next >= 0) setIndex(next)
    },
    [events],
  )
  const stage = useRef<HTMLDivElement>(null)
  const estimates = useMemo(
    () => estimatedShots(events, session.shotCues ?? []),
    [events, session.shotCues],
  )
  const sets = useMemo(() => spraySets(events, estimates), [events, estimates])
  const panel = useRef<HTMLElement>(null)
  function seeSprays() {
    panel.current?.focus({ preventScroll: true })
    panel.current?.scrollIntoView({ block: 'start' })
  }
  useEffect(() => {
    if (startSpray) seeSprays()
  }, [startSpray])
  const row = groups.All[index] ?? groups.All[0]
  const findings = useMemo(
    () => (row ? explainDuel(row.event, aspect, estimates, sets) : []),
    [row, aspect, estimates, sets],
  )
  if (!row)
    return (
      <section className="card notes">
        <h2>No flicks included</h2>
        <p>Restore a flick in Replays to review it here.</p>
        <button className="btn" onClick={replay}>
          Review excluded flicks
        </button>
      </section>
    )
  const jump: Jump = (next, time, manual, spray) => {
    setIndex(next.index)
    setMark(manual)
    setSeek({ time, spray })
  }
  function change(duel: Duel) {
    if ('flickMs' in row.event)
      revise({ ...session, events: session.events.map((e) => (e === row.event ? { ...e, duel } : e)) })
    else
      revise({
        ...session,
        encounters: session.encounters?.map((e) => (e === row.event ? { ...e, duel } : e)),
      })
  }
  return (
    <section className="duels" aria-label="Duel review">
      {session.demo ? (
        <p className="duelExplain">
          Press play or select a time in the clip index. Use 3× zoom to check the head markers. This
          sample stays out of your history.
        </p>
      ) : (
        !!session.encounters?.length && (
          <p className="duelExplain">
            Encounters show targets near the crosshair without a confirmed flick. They stay out of your
            sensitivity results.
          </p>
        )
      )}
      <div className="duelBoard">
        <div className="duelStage" ref={stage} tabIndex={-1}>
          <DuelPlayer
            session={session}
            file={file}
            attach={attach}
            event={row.event}
            seek={seek}
            onTime={setTime}
            onReady={setReady}
            followTrack={session.demo ? followTrack : undefined}
            mark={mark}
            onMark={setMark}
          />
          {file && seek.spray?.event === row.event && (
            <SprayNavigator
              run={seek.spray}
              shotTime={seek.time}
              open={(shot) => jump(row, shot.time, shot.head, seek.spray)}
              back={seeSprays}
            />
          )}
          <Notes
            aspect={aspect}
            key={row.event.time}
            row={row}
            cues={(session.shotCues ?? []).filter(
              (t) => t >= row.event.time - 0.35 && t <= row.event.time + 0.85,
            )}
            ready={ready}
            time={time}
            mark={mark}
            change={change}
            jump={jump}
          />
        </div>
        <Queue
          groups={groups}
          selected={row}
          jump={jump}
          seeSprays={sets.marks.length || sets.estimates.length ? seeSprays : undefined}
        />
      </div>
      <section className="playerView duelReview" aria-label="Duel diagnosis">
        <h2>
          {row.event.duel?.end?.kind === 'Whiff'
            ? 'What may explain the whiff'
            : row.event.duel?.end?.kind === 'Kill'
              ? 'Review the kill'
              : 'Review the duel'}{' '}
          · {row.index + 1}
        </h2>
        <p>
          {row.event.duel?.end
            ? 'Result marked by you.'
            : 'Mark a whiff or kill above to record the result.'}{' '}
          Crosshair position alone cannot confirm a hit or explain a death.
        </p>
        {!findings.length && (
          <p>
            No clear error in the available frames. Mark the first bullet and check the ring placement.
          </p>
        )}
        {findings.map((f, i) => (
          <div className="finding" key={i}>
            <div>
              <small>{i ? 'Also check' : 'Check first'}</small>
              <h3>{f.title}</h3>
            </div>
            <div>
              <p>{f.evidence}</p>
              <p>{f.practice}</p>
            </div>
            {file && (
              <button
                className="link"
                onClick={() => {
                  jump(row, f.time, f.head)
                  stage.current?.focus({ preventScroll: true })
                  stage.current?.scrollIntoView({ block: 'start' })
                }}
              >
                See {preciseClock(f.time)}
              </button>
            )}
          </div>
        ))}
      </section>
      <SprayReview
        ref={panel}
        sets={sets}
        cursor={seek}
        aspect={aspect}
        attached={!!file}
        open={(run, shot) => {
          jump(groups.All[events.indexOf(run.event)], shot.time, shot.head, run)
          stage.current?.focus({ preventScroll: true })
          stage.current?.scrollIntoView({ block: 'start' })
        }}
      />
      <Breakdowns events={events} aspect={aspect} estimates={estimates} />
      <MovementReview
        events={events}
        aspect={aspect}
        open={(event) => {
          jump(groups.All[events.indexOf(event)], event.time)
          stage.current?.scrollIntoView({ block: 'start' })
        }}
      />
      <HeightMap
        events={events}
        aspect={aspect}
        open={(event) => {
          jump(groups.All[events.indexOf(event)], startHead(event)!.time)
          stage.current?.scrollIntoView({ block: 'start' })
        }}
      />
    </section>
  )
}
