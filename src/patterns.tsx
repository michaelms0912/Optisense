import { contrast, missBias, type Pattern } from './aimHistory'

export function PatternTable({
  label,
  rows,
  showBias,
}: {
  label: string
  rows: Pattern[]
  showBias?: boolean
}) {
  if (!rows.length) return null
  const gap = contrast(rows)
  const bias = showBias && missBias(rows)
  return (
    <div className="patternTable">
      <table aria-label={label}>
        <thead>
          <tr>
            <th>{label}</th>
            <th>Flicks</th>
            <th>Over</th>
            <th>Under</th>
            <th>Accuracy</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row">
                {r.label}
                {r.estimates > 0 && <small>{r.estimates} estimated</small>}
              </th>
              <td>{r.count}</td>
              <td>{r.overRate}%</td>
              <td>{r.underRate}%</td>
              <td>{r.accuracy}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {gap ? (
        <p>
          <strong>{gap.worst.label}</strong> trailed {gap.best.label} by {gap.gap} accuracy points.{' '}
          {gap.worst.overRate > gap.worst.underRate
            ? 'Try braking earlier on the first stop.'
            : gap.worst.underRate > gap.worst.overRate
              ? 'Practice reaching the target in one movement.'
              : 'Repeat both at the same pace.'}
        </p>
      ) : bias ? (
        <p>
          <strong>{bias.label}</strong> · {bias.over} {bias.over === 1 ? 'overflick' : 'overflicks'} and{' '}
          {bias.under} {bias.under === 1 ? 'underflick' : 'underflicks'} in {bias.count} attempts.{' '}
          {bias.lead > 0
            ? 'Try slowing sooner as you approach the target.'
            : 'Let the first movement travel a little farther.'}
        </p>
      ) : null}
    </div>
  )
}
