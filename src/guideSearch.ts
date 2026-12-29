import { Children, isValidElement, type ReactNode } from 'react'

interface Entry {
  topic: number
  paragraph: number
  section: string
  text: string
  content: string
  titles: string
}

function readable(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(readable).join(' ')
  if (isValidElement<{ children: ReactNode }>(node)) return readable(node.props.children)
  return ''
}

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/warm[ -]?up/g, 'warmup')
    .replace(/back[ -]?up/g, 'backup')
    .replace(/slow[ -]?mo(tion)?/g, 'slowmotion')
    .replace(/sens\b/g, 'sensitivity')
    .replace(/enemies/g, 'enemy')
    .replace(/\b(?:vids?|videos?)\b/g, 'recording')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

// Derive the index from the guide itself so a changed label or shortcut can't
// leave a second copy of the instructions behind. Skip third-party licenses.
export function guideIndex(topics: { label: string; title: string; body: ReactNode }[]) {
  const entries: Entry[] = []
  topics.forEach(({ label, title, body }, topic) => {
    if (!isValidElement<{ children: ReactNode }>(body)) return
    let section = title
    Children.toArray(body.props.children).forEach((part, i) => {
      if (!isValidElement(part) || part.type === 'details') return
      const text = readable(part)
        .replace(/\s+/g, ' ')
        .replace(/ +([,.])/g, '$1')
        .trim()
      if (part.type === 'h4') {
        section = text
        return
      }
      entries.push({
        topic,
        paragraph: i,
        section,
        text,
        content: normalize(text),
        titles: normalize(label + ' ' + section),
      })
    })
  })
  return entries
}

const filler = new Set(
  'what why when where how do i does it the a an to my is in of for and can you'.split(' '),
)
export function guideResults(entries: Entry[], query: string) {
  const phrase = normalize(query)
  const terms = [...new Set(phrase.split(' ').filter((t) => t && !filler.has(t)))]
  if (!terms.length) return []
  // A question such as “How do I check impact?” should still prefer the
  // exact control name over a paragraph containing “check visible impacts”.
  const exact = ' ' + terms.join(' ') + ' '
  const found = new Map<string, { entry: Entry; score: number }>()
  for (const entry of entries) {
    const { titles, content } = entry
    let score = 0
    for (const term of terms) {
      const prefix = term.length > 3 && term.endsWith('s') ? term.slice(0, -1) : term
      const body = (' ' + content).includes(' ' + prefix)
      const heading = (' ' + titles).includes(' ' + prefix)
      if (!heading && !body) {
        score = 0
        break
      }
      score += (body ? 2 : 0) + (heading ? 3 : 0)
    }
    if (!score) continue
    if (titles.includes(phrase) || (' ' + titles + ' ').includes(exact)) score += 6
    if (content.includes(phrase) || (' ' + content + ' ').includes(exact)) score += 4
    const id = entry.topic + '/' + entry.section
    if ((found.get(id)?.score ?? 0) < score) found.set(id, { entry, score })
  }
  return [...found.values()].sort((a, b) => b.score - a.score).map(({ entry }) => entry)
}
