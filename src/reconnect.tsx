import { useRef, useState } from 'react'
import { fingerprint, recordingTypes } from './data'
import type { Session } from './types'

/** A recording is optional for reviewing saved data. Never attach a file to a
 * different session if the user leaves the view during fingerprinting. */
export function Reconnect({ session, attach }: { session: Session; attach: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [checking, check] = useState(false)
  const [error, warn] = useState('')
  return (
    <div className="reconnect">
      <button className="btn" disabled={checking} onClick={() => input.current?.click()}>
        {checking ? 'Checking file…' : 'Choose recording'}
      </button>
      <input
        key={session.id}
        ref={input}
        className="hidden"
        type="file"
        accept={recordingTypes}
        disabled={checking}
        aria-label={'Choose original ' + session.name}
        onChange={async (e) => {
          const picker = e.currentTarget
          const file = picker.files?.[0]
          picker.value = ''
          if (!file) return
          check(true)
          warn('')
          try {
            const matches = (await fingerprint(file)) === session.id
            if (input.current !== picker) return
            if (matches) attach(file)
            else warn('That file does not match this session.')
          } catch {
            warn('Could not read the file. Choose the original recording again.')
          } finally {
            check(false)
          }
        }}
      />
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
