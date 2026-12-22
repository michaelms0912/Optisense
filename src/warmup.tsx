const levels = Array.from({ length: 10 }, (_, i) => i + 1)

type Rating = {
  value?: number
  change: (value?: number) => void
}

/** A blank rating means the player skipped the question. Never assume a midpoint. */
export function Warmup({ value, change }: Rating) {
  return (
    <fieldset className="warmup">
      <legend>How warmed up were you?</legend>
      {value === undefined ? (
        <small>Optional</small>
      ) : (
        <button type="button" onClick={() => change()} aria-label="Clear warm-up rating">
          Clear
        </button>
      )}
      <div>
        {levels.map((n) => (
          <label key={n}>
            <input
              type="radio"
              name="warmup"
              value={n}
              checked={value === n}
              onChange={() => change(n)}
              aria-label={n + ' out of 10'}
            />
            {n}
          </label>
        ))}
      </div>
      <p>
        <span>Cold</span>
        <span>Fully warmed up</span>
      </p>
    </fieldset>
  )
}

export function QueueWarmup({ file, value, change }: Rating & { file: string }) {
  return (
    <select
      aria-label={'Warm-up for ' + file}
      value={value ?? ''}
      onChange={(e) => change(e.target.value ? Number(e.target.value) : undefined)}
    >
      <option value="">Unrated</option>
      {levels.map((n) => (
        <option key={n} value={n}>
          {n}/10
        </option>
      ))}
    </select>
  )
}
