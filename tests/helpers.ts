import type { AimEvent, Session } from '../src/types'

export const id = (n: number) => '1000-' + n.toString(16).padStart(64, '0')

export function flick(time: number, changes: Partial<AimEvent> = {}): AimEvent {
  return {
    time,
    outcome: 'accurate',
    direction: 'right',
    x: 0.002,
    y: 0,
    reactionMs: 200,
    flickMs: 200,
    smoothness: 80,
    tracking: 60,
    corrections: 1,
    jitter: 10,
    placement: 2,
    trace: [
      { time: time - 0.2, x: 0.65, y: 0.5, radius: 0.01 },
      { time: time - 0.1, x: 0.55, y: 0.5, radius: 0.01 },
      { time, x: 0.498, y: 0.5, radius: 0.01 },
    ],
    ...changes,
  }
}

export function session(n: number, changes: Partial<Session> = {}): Session {
  return {
    id: id(n),
    name: n + '.mp4',
    date: 1000 + n,
    duration: 100,
    events: Array.from({ length: 24 }, (_, i) =>
      flick(1 + i * 2, { direction: i % 2 ? 'left' : 'right' }),
    ),
    dpi: 800,
    sensitivity: 0.32,
    width: 1920,
    height: 1080,
    polling: 1000,
    color: 'red',
    mode: 'Practice range',
    quality: 'eco',
    ...changes,
  }
}
