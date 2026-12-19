import { cleanSession } from './backup'
import type { Session } from './types'

// Firestore limits a document to 1 MiB, including field names and the index.
export const MAX_PACKED = 1_000_000

export class TooLarge extends Error {}

const convert = async (bytes: BlobPart, stream: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer())

/** Compress a session for online storage. Rounding stays far below one pixel or frame. */
export async function pack(session: Session): Promise<Uint8Array> {
  const json = JSON.stringify(session, (key, value) =>
    typeof value === 'number' && !Number.isInteger(value)
      ? Number(value.toFixed(key === 'time' || key === 'timeOrigin' ? 6 : 5))
      : value,
  )
  const bytes = await convert(json, new CompressionStream('gzip'))
  if (bytes.length > MAX_PACKED) throw new TooLarge()
  return bytes
}

export async function unpack(bytes: Uint8Array): Promise<Session | undefined> {
  try {
    const plain = await convert(bytes as Uint8Array<ArrayBuffer>, new DecompressionStream('gzip'))
    return cleanSession(JSON.parse(new TextDecoder().decode(plain)))
  } catch {
    return
  }
}
