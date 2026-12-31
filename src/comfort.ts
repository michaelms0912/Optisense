import { cm360 } from './data'
import { compare } from './optimizer'
import { padFit } from './toolModel'
import type { Session } from './types'

export const deskDefaults = {
  width: '45',
  depth: '40',
  usable: '45',
  mouse: '6',
  reach: '20',
  turn: '180',
  style: 'Mixed',
}
export type Desk = typeof deskDefaults
export const styles = {
  Mixed:
    'Measure your usual arm sweep, then check that you still have room for a small wrist correction.',
  Wrist:
    'Measure a relaxed swipe with your forearm resting. Stop where you would usually lift the mouse.',
  Arm: 'Measure from your usual center position. Leave enough room for your forearm on both sides.',
}

export function deskError(desk: Desk) {
  const { width, depth, usable, mouse, reach, turn, style } = desk
  if (![width, depth, usable, mouse, reach].every((n) => typeof n === 'string' && +n > 0 && +n <= 1000))
    return 'Use positive distances up to 1,000 cm.'
  if (+usable > +width) return 'Usable space cannot be wider than the whole pad.'
  if (+mouse >= +usable) return 'The usable pad must be wider than the mouse.'
  if (!['90', '180', '360'].includes(turn) || typeof style !== 'string' || !Object.hasOwn(styles, style))
    return 'Choose a turn and aiming style.'
}

export function readDesk(raw: string | null): Desk {
  if (raw) {
    try {
      const desk = JSON.parse(raw)
      if (!deskError(desk)) {
        // Keep dimensions from earlier versions, dropping obsolete fields on save.
        const { width, depth, usable, mouse, reach, turn, style } = desk
        return { width, depth, usable, mouse, reach, turn, style }
      }
    } catch {
      // Use the example setup after a partial write.
    }
  }
  return deskDefaults
}

// A physical minimum for one centered swipe. Round up to an available
// thousandth in Valorant so the displayed setting actually clears the turn.
export function turnThreshold(dpi: number, travel: number, turn: number) {
  const threshold = (cm360({ dpi, sensitivity: 1 }) * turn) / (travel * 360)
  if (!(threshold > 0 && threshold <= 10)) return
  return Math.max(1, Math.ceil(threshold * 1000 - 1e-9)) / 1000
}

// Scoring can scan thousands of flicks. Only redo it when the recordings change.
export function measuredSettings(session: Session | undefined, history: Session[]) {
  if (!session || session.demo || session.reviewOnly) return []
  return compare(session, history).map((row) => ({
    ...row,
    cm: cm360({ dpi: session.dpi, sensitivity: row.sensitivity }),
  }))
}

export function measuredFit(settings: ReturnType<typeof measuredSettings>, desk: Desk) {
  if (deskError(desk)) return []
  return settings.map((row) => {
    const fit = padFit(row.cm, +desk.usable, +desk.mouse, +desk.reach, +desk.turn)!
    return { ...row, fit, fits: fit.fitsReach && fit.fitsPad }
  })
}
