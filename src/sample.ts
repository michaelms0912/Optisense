import { sampleSettings } from './data'
import clip from './sample.mp4'
import analysis from './sample-analysis.json'
import type { Session } from './types'

// Use the measurements generated from this exact encode. Demo edits only
// affect this visit, even if the visitor has imported the same file before.
export async function loadSample(signal: AbortSignal) {
  const data = await recordingBlob(clip, signal)
  const { size, ...measured } = structuredClone(analysis)
  const file = new File([data], 'Valorant sample.mp4', { type: 'video/mp4' })
  if (file.size !== size) throw new Error('Incomplete sample')
  const session: Session = {
    ...sampleSettings,
    ...measured,
    events: measured.events as Session['events'],
    id: 'match-sample',
    name: file.name,
    date: Date.now(),
    demo: true,
  }
  return { session, file }
}

export async function recordingBlob(clip: string, signal: AbortSignal) {
  let data: BlobPart
  if (clip.startsWith('data:')) {
    // The standalone page has networking disabled and embeds its own video.
    const encoded = atob(clip.slice(clip.indexOf(',') + 1))
    const bytes = new Uint8Array(encoded.length)
    for (let i = 0; i < bytes.length; i++) bytes[i] = encoded.charCodeAt(i)
    data = bytes
  } else {
    const response = await fetch(clip, { signal })
    if (!response.ok) throw new Error('Sample unavailable')
    data = await response.blob()
  }
  signal.throwIfAborted()
  return data
}
