import { useState } from 'react'

/** Fetch a release identifier only. No weights or code from imported data. */
export function DetectorVersion() {
  const [status, set] = useState<'idle' | 'checking' | 'current' | 'new' | 'offline'>('idle')
  async function check() {
    set('checking')
    try {
      const response = await fetch('./detector.json', {
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) throw new Error()
      const { detector } = await response.json()
      if (typeof detector !== 'string' || !/^[a-f0-9]{12}$/.test(detector)) throw new Error()
      set(detector === __DETECTOR__ ? 'current' : 'new')
    } catch {
      set('offline')
    }
  }
  return (
    <p className="detectorVersion">
      Local detector · <code>{__DETECTOR__}</code>{' '}
      {__WEB__ && (
        <>
          <button className="link" type="button" disabled={status === 'checking'} onClick={check}>
            {status === 'checking' ? 'Checking…' : 'Check for updates'}
          </button>
          <span role="status">
            {status === 'new' &&
              ' A different detector is available. Finish any open scans, then reload to use it. Saved sessions keep their results.'}
            {status === 'offline' && ' Could not check. You can still analyze recordings offline.'}
            {status === 'current' && ' This detector is up to date.'}
          </span>
        </>
      )}
    </p>
  )
}
