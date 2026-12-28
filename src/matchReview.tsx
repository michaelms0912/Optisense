import { useState } from 'react'
import { FlickTarget } from './charts'
import { colors, drillSettings, sens } from './data'
import drill from './drill-events.json'
import { engagements, type Outcome } from './types'
import './matchReview.css'

// Illustrate the two engagement tags a player can assign in Duels.
// Switching the example only changes who moves out from behind cover.
function AngleExample() {
  const [engagement, select] = useState<(typeof engagements)[number]>('Swing')
  const swing = engagement === 'Swing'
  return (
    <figure>
      <div className="matchVisual angleExample">
        <svg viewBox="0 0 240 246" aria-hidden="true">
          <defs>
            <pattern id="mapGrid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M0 24V0H24" fill="none" stroke="#ffffff20" />
            </pattern>
            <pattern id="coverLines" width="6" height="6" patternUnits="userSpaceOnUse">
              <path d="M0 6 6 0" stroke="#fff" opacity=".14" />
            </pattern>
          </defs>
          <path fill="url(#mapGrid)" d="M0 0h240v246H0z" />
          <g fill="#191e23" stroke="#7d878f" strokeLinejoin="round">
            <path d="M-2 29H68L84 13V-6H-2ZM-2 82H94L110 98V166H-2ZM-2 233H69L87 251H-2Z" />
            <path d="M201 -4V72L215 86H244V-4ZM244 122H209V199L197 211V251H244Z" />
            <path fill="url(#coverLines)" d="M5 92H89L100 103V156H5Z" />
            <path d="M22 166v-10m51 10v-10m27-35h10m-10 20h10M209 138h34m-34 47h34" />
          </g>
          <g className="sightLine" key={engagement}>
            <path d="M138 200 110 68Q147 42 200 63Z" fill="var(--lime)" opacity=".14" />
            <path d="M138 200 157 46" stroke="var(--lime)" strokeDasharray="3 4" />
          </g>
          <g transform={swing ? 'translate(138 200)' : 'translate(157 46)'} fill="none" stroke="white">
            <circle cx="-90" r="8" strokeDasharray="3 3" />
            <path d="M-75 0H-24l-6-6m6 6-6 6" strokeWidth="1.5" />
          </g>
          <g key={engagement + 'positions'} textAnchor="middle" fontSize="14" fontWeight="550">
            <g className={swing ? 'sidestep' : undefined} fill="var(--lime)">
              <text x="138" y="230">
                You
              </text>
              <circle cx="138" cy="200" r="9" />
              <path d="M135 187l6-7 3 9z" />
            </g>
            <g className={swing ? undefined : 'sidestep'} fill="#ff9685">
              <text x="157" y="24">
                Enemy
              </text>
              <path d="M157 35l11 11-11 11-11-11z" />
            </g>
          </g>
        </svg>
        <div className="angleSwitch" role="group" aria-label="Example duel">
          {engagements.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={name === engagement}
              onClick={() => select(name)}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      <figcaption>
        <h3>Review the duel</h3>
        <p aria-live="polite">
          {swing
            ? 'Replay your peek in slow motion. Is your crosshair at head height when you stop strafing?'
            : 'Tag holds and swings. Are you quicker to react when you peek or when your opponent does?'}
        </p>
      </figcaption>
    </figure>
  )
}

const { current, suggested, events } = drill
const long = events.filter((event) => event.outcome === 'over').length
const short = events.filter((event) => event.outcome === 'under').length
const aspect = drillSettings.height / drillSettings.width
// Use the same head-relative coordinates as the full heatmap, fitted to portrait.
const scale = Math.min(
  3350,
  ...events.map((event) => 108 / Math.max(Math.abs(event.x), Math.abs(event.y * aspect))),
)

function SampleHeatmap() {
  return (
    <figure>
      <div className="matchVisual matchHeat">
        <span>Drill · {events.length} flicks</span>
        <svg viewBox="-120 -110 240 220" aria-hidden="true">
          <g transform="scale(.66)">
            <FlickTarget />
          </g>
          {events.map((event, index) => (
            <circle
              style={{ animationDelay: 160 + index * 21 + 'ms' }}
              key={event.time}
              cx={event.x * scale}
              cy={event.y * scale * aspect}
              r="3.6"
              fill={colors[event.outcome as Outcome]}
              stroke="#000a"
            />
          ))}
        </svg>
        <div className="missCounts">
          <span style={{ color: colors.over }}>{long} long</span>
          <span style={{ color: colors.under }}>{short} short</span>
        </div>
      </div>
      <figcaption>
        <h3>Spot a pattern</h3>
        <p>
          Optisense checks at least 30 comparable flicks. Repeated overshoots to both sides can point to
          a lower sensitivity.
        </p>
      </figcaption>
    </figure>
  )
}

function SampleTest() {
  return (
    <figure>
      <div className="matchVisual matchTest">
        <span>Drill · {drillSettings.dpi} DPI</span>
        <dl>
          <dt>Starting sensitivity</dt>
          <dd>{sens(current)}</dd>
          <dt>{suggested === current ? 'Keep testing' : 'Try next'}</dt>
          <dd>{sens(suggested)}</dd>
        </dl>
      </div>
      <figcaption>
        <h3>Compare settings</h3>
        <p>
          Alternate two sensitivities over four runs in the same mode. See if you get more accurate
          without slowing down.
        </p>
      </figcaption>
    </figure>
  )
}

export function MatchReview({ showFlick }: { showFlick: () => void }) {
  return (
    <section className="siteWidth matchStory" id="why" tabIndex={-1} aria-labelledby="whyTitle">
      <div className="matchIntro">
        <span>Why Optisense</span>
        <h2 id="whyTitle">Does your sens hold up in a match?</h2>
        <p>
          A converter matches turn distance, and an aim trainer scores a drill. Optisense bases its
          suggestions on your recorded duels, even when you and your opponent are both moving.
        </p>
        <button type="button" onClick={showFlick}>
          Watch a practice flick
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path d="M3 3l12 12M4 15h11V4" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </button>
      </div>
      <AngleExample />
      <SampleHeatmap />
      <SampleTest />
    </section>
  )
}
