import { cm360, defaults, edpi } from './data'
import { flickDistance } from './fixes'
import { MAX_SHOTS, shotError, reactionTime } from './duelLogic'
import {
  engagements,
  movements,
  shotTypes,
  terrains,
  type AimEvent,
  type Area,
  type Duel,
  type HeadSample,
  type Session,
  type Settings,
  type Shot,
  type Trial,
} from './types'

// Saved data can come from an edited file or another device. Rebuild every
// record from known fields, so nothing unexpected reaches the dashboard.
type Raw = Record<string, unknown>
class Invalid extends Error {}

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)
function num(v: unknown, min = -1e9, max = 1e15): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new Invalid()
  return v
}
const maybe = (v: unknown, min?: number, max?: number) =>
  v === null || v === undefined ? null : num(v, min, max)
function one<T extends string>(v: unknown, options: readonly T[]): T {
  if (!options.includes(v as T)) throw new Invalid()
  return v as T
}
function rows(v: unknown, limit: number): Raw[] {
  if (!Array.isArray(v) || v.length > limit || !v.every(isObject)) throw new Invalid()
  return v
}
const outcomes = ['accurate', 'over', 'under'] as const

const cleanSample = (p: Raw): HeadSample => ({
  ...(typeof p.outlineVisible === 'boolean' && { outlineVisible: p.outlineVisible }),
  time: num(p.time, 0),
  x: num(p.x, -1, 2),
  y: num(p.y, -1, 2),
  radius: num(p.radius, 0, 1),
})

function cleanDuel(v: unknown, duration: number): Duel {
  if (!isObject(v)) throw new Invalid()
  const duel: Duel = {}
  if (v.appeared !== undefined) duel.appeared = num(v.appeared, 0, duration)
  if (v.responded !== undefined && duel.appeared !== undefined)
    duel.responded = num(v.responded, duel.appeared, duration)
  if (v.pressure !== undefined) duel.pressure = one(v.pressure, ['High', 'Normal'] as const)
  if (v.terrain !== undefined) duel.terrain = one(v.terrain, terrains)
  if (v.movement !== undefined) duel.movement = one(v.movement, [...movements, 'Unclassified'] as const)
  if (v.engagement !== undefined) duel.engagement = one(v.engagement, engagements)
  if (v.end !== undefined) {
    if (!isObject(v.end)) throw new Invalid()
    duel.end = { time: num(v.end.time, 0, duration), kind: one(v.end.kind, ['Kill', 'Whiff'] as const) }
  }
  if (v.shots !== undefined) {
    duel.shots = []
    for (const raw of rows(v.shots, MAX_SHOTS)) {
      const shot: Shot = { kind: one(raw.kind, shotTypes), time: num(raw.time, 0, duration) }
      if (raw.head !== undefined) {
        if (!isObject(raw.head)) throw new Invalid()
        const head = cleanSample(raw.head)
        if (
          !head.radius ||
          Math.abs(shot.time - head.time) > 0.001 ||
          head.x < 0 ||
          head.x > 1 ||
          head.y < 0 ||
          head.y > 1
        )
          throw new Invalid()
        shot.head = head
      }
      if (shotError(duel, shot)) throw new Invalid()
      duel.shots.push(shot)
    }
    duel.shots.sort((a, b) => a.time - b.time)
  }
  return duel
}

function cleanEvent(e: Raw, duration: number): AimEvent {
  // Corrupt optional notes should never prevent recovering the underlying clip.
  const duel = e.duel !== undefined && attempt(() => cleanDuel(e.duel, duration))
  const detected = isObject(e.detected) ? e.detected : undefined
  return {
    ...(duel && { duel }),
    time: num(e.time, 0),
    outcome: one(e.outcome, outcomes),
    direction: one(e.direction, ['left', 'right', 'up', 'down'] as const),
    x: num(e.x, -1, 1),
    y: num(e.y, -1, 1),
    reactionMs: maybe(e.reactionMs, 0),
    flickMs: num(e.flickMs, 0, 10000),
    smoothness: maybe(e.smoothness, 0, 100),
    tracking: maybe(e.tracking, 0, 100),
    corrections: maybe(e.corrections, 0),
    jitter: maybe(e.jitter, 0, 100),
    placement: num(e.placement, 0, 100),
    ...(e.trace !== undefined && { trace: rows(e.trace, 128).map(cleanSample) }),
    ...(e.reviewReason === 'similar' && { reviewReason: 'similar' as const }),
    ...(e.feedback !== undefined && {
      feedback: one(e.feedback, ['enemy', 'ability', 'teammate', 'map', 'corpse'] as const),
    }),
    ...(e.confidence !== undefined && {
      confidence: one(e.confidence, ['high', 'medium', 'low'] as const),
    }),
    ...(typeof e.signature === 'string' &&
      /^[0-9a-f]{40}$/.test(e.signature) && { signature: e.signature }),
    ...(e.ignored === true && { ignored: true }),
    ...(e.added === true && { added: true }),
    ...(detected && {
      detected: {
        x: num(detected.x, -1, 1),
        y: num(detected.y, -1, 1),
        outcome: one(detected.outcome, outcomes),
      },
    }),
  }
}

export const MAX_AREAS = 6
const cleanAreas = (v: unknown): Area[] =>
  rows(v, MAX_AREAS).map((a) => ({
    x: num(a.x, 0, 1),
    y: num(a.y, 0, 1),
    width: num(a.width, 0, 1),
    height: num(a.height, 0, 1),
  }))

function settingsOf(v: Raw): Settings {
  return {
    dpi: num(v.dpi, 1, 100000),
    sensitivity: num(v.sensitivity, 0.001, 10),
    width: num(v.width, 320, 16384),
    height: num(v.height, 180, 16384),
    polling: num(v.polling, 1, 16000),
    color: one(v.color, ['red', 'yellow', 'purple'] as const),
    mode: one(v.mode, ['Deathmatch', 'Competitive', 'Practice range'] as const),
    quality: one(v.quality, ['eco', 'balanced', 'full'] as const),
    ...(Array.isArray(v.ignore) && v.ignore.length > 0 && { ignore: cleanAreas(v.ignore) }),
  }
}

function attempt<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch (error) {
    if (error instanceof Invalid) return
    throw error
  }
}

/** IDs combine the file size and a SHA-256 hash. They also name the online copy. */
const ID = /^\d{1,16}-[0-9a-f]{64}$/

export function cleanSession(v: unknown): Session | undefined {
  return attempt(() => {
    if (!isObject(v) || typeof v.id !== 'string' || !ID.test(v.id)) throw new Invalid()
    if (typeof v.name !== 'string') throw new Invalid()
    const duration = num(v.duration, 0)
    const events = rows(v.events, 50000).map((e) => cleanEvent(e, duration))
    const encounters = attempt(() =>
      rows(v.encounters, 10000).map((raw) => {
        const time = num(raw.time, 0, duration)
        const trace = rows(raw.trace, 128).map(cleanSample)
        const head = trace.find((p) => Math.abs(p.time - time) <= 0.001)
        if (!head || !head.radius) throw new Invalid()
        const duel = raw.duel !== undefined && attempt(() => cleanDuel(raw.duel, duration))
        return { time, x: 0.5 - head.x, y: 0.5 - head.y, trace, ...(duel && { duel }) }
      }),
    )
    const shotCues = attempt(() => {
      if (!Array.isArray(v.shotCues) || v.shotCues.length > 50000) throw new Invalid()
      return v.shotCues.map((time) => num(time, 0, duration)).sort((a, b) => a - b)
    })
    if (!events.length && !encounters?.length) throw new Invalid()
    const audit = attempt(() =>
      rows(v.audit, 10000).map((entry) => {
        if (typeof entry.reason !== 'string' || typeof entry.accepted !== 'boolean') throw new Invalid()
        const start = num(entry.start, 0, duration + 0.001)
        const end = num(entry.end, start, duration + 0.001)
        return {
          start,
          end,
          time: num(entry.time, 0, duration + 0.001),
          frames: num(entry.frames, 1, 10000000),
          x: num(entry.x, 0, 1),
          y: num(entry.y, 0, 1),
          reason: entry.reason.slice(0, 180),
          accepted: entry.accepted,
          ...(typeof entry.signature === 'string' &&
            /^[0-9a-f]{40}$/.test(entry.signature) && { signature: entry.signature }),
          ...(!entry.accepted &&
            entry.feedback !== undefined && {
              feedback: one(entry.feedback, ['enemy', 'map', 'teammate', 'corpse', 'ability'] as const),
            }),
        }
      }),
    )
    const omitted = attempt(() => num(v.omittedTracks, 0))
    // A damaged optional rating shouldn't discard an otherwise usable recording.
    const warmup = v.warmup
    return {
      ...settingsOf(v),
      id: v.id,
      ...(typeof v.detector === 'string' &&
        /^[0-9a-f]{12}$/.test(v.detector) && { detector: v.detector }),
      name: v.name.slice(0, 300),
      date: num(v.date, 0, 8.64e15),
      duration,
      ...(audit?.length && { audit }),
      ...(omitted && { omittedTracks: omitted }),
      events: events.sort((a, b) => a.time - b.time),
      ...(encounters?.length && { encounters }),
      ...(shotCues?.length && { shotCues }),
      ...(typeof warmup === 'number' &&
        Number.isInteger(warmup) &&
        warmup >= 1 &&
        warmup <= 10 && { warmup }),
      ...(typeof v.map === 'string' && { map: v.map.slice(0, 40) }),
      ...(typeof v.agent === 'string' && { agent: v.agent.slice(0, 40) }),
      ...(typeof v.agentKey === 'string' &&
        /^[0-9a-f]{1,512}$/.test(v.agentKey) && { agentKey: v.agentKey }),
      ...(typeof v.mapKey === 'string' && /^[0-9a-f]{1,512}$/.test(v.mapKey) && { mapKey: v.mapKey }),
      ...(v.warmupMinutes !== undefined && { warmupMinutes: num(v.warmupMinutes, 0, 1440) }),
      ...(v.playedMinutes !== undefined && { playedMinutes: num(v.playedMinutes, 0, 1440) }),
      ...(v.skippedSeconds !== undefined && { skippedSeconds: num(v.skippedSeconds, 0) }),
      ...(v.sourceWidth !== undefined && { sourceWidth: num(v.sourceWidth, 1) }),
      ...(v.sourceHeight !== undefined && { sourceHeight: num(v.sourceHeight, 1) }),
      ...(v.sourceFps !== undefined && { sourceFps: num(v.sourceFps, 0) }),
      ...(v.recorded !== undefined && { recorded: num(v.recorded, 0, 8.64e15) }),
      ...(v.updated !== undefined && { updated: num(v.updated, 0, 8.64e15) }),
      ...(v.timeOrigin !== undefined && { timeOrigin: num(v.timeOrigin, 0) }),
      ...(v.reviewOnly === true && { reviewOnly: true }),
    }
  })
}

/** Settings from an older version may lack newer fields, so fill those in. */
export const cleanSettings = (v: unknown): Settings | undefined =>
  attempt(() => settingsOf({ ...defaults, ...(isObject(v) ? v : {}) }))

export function cleanTrial(v: unknown): Trial | undefined {
  if (!isObject(v)) return
  return attempt(() => {
    if (!isObject(v.settings) || !Array.isArray(v.include)) throw new Invalid()
    return {
      created: num(v.created, 0, 8.64e15),
      first: num(v.first, 0.001, 10),
      second: num(v.second, 0.001, 10),
      include: v.include.filter((id): id is string => typeof id === 'string').slice(0, 4),
      settings: settingsOf(v.settings),
    }
  })
}

/** A damaged profile must not overwrite a valid copy on another device. */
export function cleanProfile(v: unknown, updated: unknown) {
  return attempt(() => {
    if (!isObject(v)) throw new Invalid()
    const settings = isObject(v.settings) ? cleanSettings(v.settings) : undefined
    const trial = cleanTrial(v.trial)
    if ((v.settings !== undefined && !settings) || (v.trial !== undefined && !trial)) throw new Invalid()
    return {
      updated: num(updated, 0, 8.64e15),
      ...(settings && { settings }),
      ...(trial && { trial }),
    }
  })
}

export function makeBackup(sessions: Session[], settings: Settings) {
  return JSON.stringify({
    app: 'optisense',
    version: 1,
    exported: new Date().toISOString(),
    settings,
    sessions: sessions.filter((s) => !s.demo),
  })
}

export function readBackup(text: string) {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    throw new Error('This file is not an Optisense backup.')
  }
  if (!isObject(file) || file.app !== 'optisense' || !Array.isArray(file.sessions))
    throw new Error('This file is not an Optisense backup.')
  if (file.version !== 1)
    throw new Error('This backup comes from a newer version. Reload Optisense to update it.')
  const sessions = file.sessions.map(cleanSession)
  return {
    sessions: sessions.filter((s) => s !== undefined),
    invalid: sessions.filter((s) => s === undefined).length,
    settings: isObject(file.settings) ? cleanSettings(file.settings) : undefined,
  }
}

export const changedAt = (s: Session) => s.updated ?? s.date

/** Add missing sessions and replace only those the backup has a newer copy of. */
export function mergeBackup(current: Session[], incoming: Session[]) {
  const saved = new Map(current.map((s) => [s.id, s]))
  const latest = new Map<string, Session>()
  for (const session of incoming) {
    const previous = latest.get(session.id)
    if (!previous || changedAt(session) > changedAt(previous)) latest.set(session.id, session)
  }
  const added: Session[] = []
  const newer: Session[] = []
  for (const session of latest.values()) {
    const match = saved.get(session.id)
    if (!match) added.push(session)
    else if (changedAt(session) > changedAt(match)) newer.push(session)
  }
  return { added, newer }
}

// Spreadsheets run text that starts with these characters as a formula.
function cell(value: string | number | null | undefined) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return String(value)
  const safe = /^[=+\-@\t\r]/.test(value) ? "'" + value : value
  return /[",\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe
}
const round = (n: number | undefined, digits: number) =>
  n === undefined ? undefined : Number(n.toFixed(digits))

/** One row per flick, with its session settings repeated for filtering. */
export function makeCsv(sessions: Session[]) {
  const columns: [string, (s: Session, e: AimEvent) => string | number | null | undefined][] = [
    ['recording', (s) => s.name],
    ['analyzed', (s) => new Date(s.date).toISOString()],
    ['recorded', (s) => (s.recorded === undefined ? null : new Date(s.recorded).toISOString())],
    ['mode', (s) => s.mode],
    ['dpi', (s) => s.dpi],
    ['sensitivity', (s) => s.sensitivity],
    ['edpi', (s) => round(edpi(s), 2)],
    ['cm_per_360', (s) => round(cm360(s), 2)],
    ['review_only', (s) => (s.reviewOnly ? 'yes' : 'no')],
    ['time_seconds', (_, e) => round(e.time, 3)],
    ['outcome', (_, e) => e.outcome],
    ['direction', (_, e) => e.direction],
    ['included', (_, e) => (e.ignored ? 'no' : 'yes')],
    ['source', (_, e) => (e.added ? 'added by hand' : e.detected ? 'corrected' : 'detected')],
    ['distance_percent', (s, e) => round((flickDistance(e, s.width / s.height) ?? NaN) * 100, 2)],
    ['offset_x_percent', (_, e) => round(e.x * 100, 3)],
    ['offset_y_percent', (_, e) => round(e.y * 100, 3)],
    ['flick_ms', (_, e) => e.flickMs],
    ['reaction_ms', (_, e) => reactionTime(e)],
    ['smoothness', (_, e) => e.smoothness],
    ['tracking', (_, e) => e.tracking],
    ['corrections', (_, e) => e.corrections],
    ['shakiness', (_, e) => e.jitter],
    ['height_error_percent', (_, e) => round(e.placement, 2)],
    ['map', (s) => s.map],
    ['agent', (s) => s.agent],
    ['feedback', (_, e) => e.feedback],
    ['movement_tag', (_, e) => e.duel?.movement],
    ['detection_confidence', (_, e) => e.confidence],
    ['warmup_minutes', (s) => s.warmupMinutes],
    ['minutes_played', (s) => s.playedMinutes],
    ['warmup', (s) => s.warmup],
  ]
  const lines = [columns.map(([name]) => name).join(',')]
  for (const s of sessions)
    for (const e of s.events)
      lines.push(
        columns
          .map(([, read]) => {
            const value = read(s, e)
            return cell(Number.isNaN(value) ? null : value)
          })
          .join(','),
      )
  return lines.join('\r\n') + '\r\n'
}

/** Save generated text as a file without contacting a server. */
export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
