import { useEffect, useState, type FormEvent } from 'react'
import type { Account } from './cloud'
import { Modal } from './forms'
import { loadCloud, type Status } from './library'
import { StatusIcon } from './status'

type View = 'sign-in' | 'sign-up' | 'reset'

const Google = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
    <path
      fill="#EA4335"
      d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.9-6.9C35.9 2.4 30.5 0 24 0 14.6 0 6.5 5.4 2.6 13.2l8 6.2C12.4 13.7 17.7 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M47 24.6c0-1.6-.2-3.1-.4-4.6H24v9h12.9c-.6 3-2.2 5.5-4.8 7.2l7.7 6C44.4 38 47 31.9 47 24.6z"
    />
    <path
      fill="#FBBC05"
      d="M10.5 28.6c-.5-1.5-.8-3-.8-4.6s.3-3.2.8-4.6l-8-6.2C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.2z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-5 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-8 6.2C6.5 42.6 14.6 48 24 48z"
    />
  </svg>
)

const statusText: Record<Status, string> = {
  saved: 'Everything is saved to your account.',
  syncing: 'Saving to your account…',
  offline: 'You are offline. Changes are safe on this device and will be saved when you reconnect.',
  error: 'Could not reach your account. Changes are safe on this device.',
}

export function AccountDialog({
  account,
  setAccount,
  connect,
  status,
  large,
  retry,
  guests,
  adopt,
  unsaved,
  device,
  close,
}: {
  account?: Account
  setAccount: (account?: Account) => void
  connect: () => Promise<void>
  status: Status
  large: number
  retry: () => void
  guests: () => Promise<unknown[]>
  adopt: () => Promise<void>
  unsaved: () => Promise<number>
  /** Take hold of this device's copy before signing out. */
  device: () => { stop: () => Promise<void>; resume: () => void; forget: () => Promise<void> }
  close: () => void
}) {
  const [view, setView] = useState<View>('sign-in')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [info, tell] = useState('')
  const [loose, setLoose] = useState(0)
  const [leaving, setLeaving] = useState(0)
  const [deleting, setDeleting] = useState(false)
  const uid = account?.uid
  // Prepare sign-in as the window opens. Browsers block the Google window if
  // it appears long after the click.
  useEffect(() => {
    connect().catch(() => fail('Could not load sign-in. Check your connection and reload the page.'))
  }, [])
  useEffect(() => {
    if (!uid) return
    guests()
      .then((rows) => setLoose(rows.length))
      .catch(() => {})
  }, [uid])

  async function run(action: (cloud: Awaited<ReturnType<typeof loadCloud>>) => Promise<unknown>) {
    setBusy(true)
    fail('')
    tell('')
    const cloud = await loadCloud().catch(() => undefined)
    try {
      if (!cloud) throw new Error()
      await action(cloud)
    } catch (e) {
      if (!cloud) fail('Could not load sign-in. Check your connection and reload the page.')
      else if (!cloud.dismissed(e)) fail(cloud.explain(e))
    } finally {
      setBusy(false)
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const password = String(new FormData(e.currentTarget).get('password') ?? '')
    const address = email.trim()
    void run(async (cloud) => {
      if (view === 'reset') {
        await cloud.resetPassword(address)
        tell('If an account uses that email, a reset link is on its way. Check your spam folder too.')
        setView('sign-in')
      } else if (view === 'sign-up') await cloud.signUp(address, password)
      else await cloud.signIn(address, password)
    })
  }
  async function signOut(force = false) {
    if (!force) {
      setBusy(true)
      const count = await unsaved()
      setBusy(false)
      if (count) return setLeaving(count)
    }
    await run(async (cloud) => {
      const copy = device()
      await cloud.leave()
      await copy.forget()
      close()
    })
  }

  const message = (
    <>
      {error && <p role="alert">{error}</p>}
      {info && <p role="status">{info}</p>}
    </>
  )
  if (account && deleting)
    return (
      <Modal title="Delete account?" close={busy ? undefined : close}>
        <form
          className="account"
          onSubmit={(e) => {
            e.preventDefault()
            const password = new FormData(e.currentTarget).get('password')
            void run(async (cloud) => {
              await cloud.confirm(account.password ? String(password ?? '') : undefined)
              // Nothing may be saved again while the account is being removed.
              const copy = device()
              await copy.stop()
              try {
                await cloud.deleteAccount()
              } catch (error) {
                copy.resume()
                throw error
              }
              await copy.forget()
              close()
            })
          }}
        >
          <p>
            This permanently removes {account.email}, its saved history and its settings from every
            device. Your video files are not affected. Back up your history first if you want to keep it.
          </p>
          {account.password ? (
            <label>
              Confirm your password
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
          ) : (
            <p>Google will ask you to confirm that it is you.</p>
          )}
          {message}
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setDeleting(false)}>
              Keep account
            </button>
            <button className="btn danger" disabled={busy}>
              {busy ? 'Deleting…' : 'Delete everything'}
            </button>
          </div>
        </form>
      </Modal>
    )
  if (account)
    return (
      <Modal title="Your account" close={busy ? undefined : close}>
        <div className="account">
          <p className="who">{account.email}</p>
          <p className="syncLine" role="status">
            <StatusIcon status={status} />{' '}
            {status === 'saved' && large > 0 ? 'Account sync finished.' : statusText[status]}
            {(status === 'error' || status === 'offline') && (
              <button className="link" onClick={retry}>
                Try again
              </button>
            )}
          </p>
          {large > 0 && (
            <p>
              {large === 1 ? '1 recording is' : large + ' recordings are'} too large for your account and
              only saved on this device. Use Back up in History to keep a copy.
            </p>
          )}
          {loose > 0 && (
            <div className="prompt">
              <p>
                {loose === 1 ? '1 recording was' : loose + ' recordings were'} analyzed in this browser
                before you signed in.
              </p>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await adopt()
                    tell(loose === 1 ? 'Added to your account.' : `Added ${loose} to your account.`)
                    setLoose(0)
                  })
                }
              >
                Add to my account
              </button>
            </div>
          )}
          {!account.verified && account.password && (
            <p>
              Confirm your email with the link we sent, so you can recover this account.{' '}
              <button
                className="link"
                disabled={busy}
                onClick={() =>
                  run(async (cloud) => {
                    const fresh = await cloud.refresh()
                    setAccount(fresh)
                    if (fresh?.verified) return tell('Your email is confirmed.')
                    await cloud.resendVerification()
                    tell('A new link is on its way.')
                  })
                }
              >
                I confirmed it, or send a new link
              </button>
            </p>
          )}
          {message}
          {leaving > 0 ? (
            <div className="prompt">
              <p role="alert">
                {leaving === 1 ? '1 change has' : leaving + ' changes have'} not been saved to your
                account. Signing out removes them from this device.
              </p>
              <div className="actions">
                <button className="btn" onClick={() => setLeaving(0)}>
                  Stay signed in
                </button>
                <button className="btn danger" disabled={busy} onClick={() => signOut(true)}>
                  Sign out anyway
                </button>
              </div>
            </div>
          ) : (
            <div className="actions split">
              <button className="link quiet" disabled={busy} onClick={() => setDeleting(true)}>
                Delete account
              </button>
              <button className="btn" disabled={busy} onClick={() => signOut()}>
                Sign out
              </button>
            </div>
          )}
        </div>
      </Modal>
    )

  const title = { 'sign-in': 'Sign in', 'sign-up': 'Create account', reset: 'Reset password' }[view]
  const change = (next: View) => {
    setView(next)
    fail('')
    tell('')
  }
  return (
    <Modal title={title} close={busy ? undefined : close}>
      <div className="account">
        <p>
          {view === 'reset'
            ? 'Enter your email and we will send you a link to choose a new password.'
            : 'Save your history and settings, and open them on any computer. Videos are never uploaded.'}
        </p>
        {view !== 'reset' && (
          <>
            <button
              className="btn wide google"
              disabled={busy}
              onClick={() => run((cloud) => cloud.signInWithGoogle())}
            >
              <Google /> Continue with Google
            </button>
            <div className="or">or</div>
          </>
        )}
        <form onSubmit={submit}>
          <label>
            Email
            <input
              type="email"
              name="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          {view !== 'reset' && (
            <label>
              Password
              <input
                key={view}
                type="password"
                name="password"
                required
                minLength={view === 'sign-up' ? 8 : undefined}
                autoComplete={view === 'sign-up' ? 'new-password' : 'current-password'}
              />
              {view === 'sign-up' && <small>At least 8 characters</small>}
            </label>
          )}
          {message}
          <button className="btn primary wide" disabled={busy}>
            {busy ? 'One moment…' : view === 'reset' ? 'Send reset link' : title}
          </button>
        </form>
        <div className="switches">
          {view === 'sign-in' ? (
            <>
              <button className="link" onClick={() => change('sign-up')}>
                Create an account
              </button>
              <button className="link quiet" onClick={() => change('reset')}>
                Forgot password?
              </button>
            </>
          ) : (
            <button className="link" onClick={() => change('sign-in')}>
              Back to sign in
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
