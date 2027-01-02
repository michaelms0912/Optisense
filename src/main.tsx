import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Upload, ChevronDown, X, Check } from 'lucide-react'
import mark from '../desktop/mark.svg'
import { clock, playedAt, sens, shortDate } from './data'
import { cleanSettings, download, makeBackup, makeCsv, mergeBackup, readBackup } from './backup'
import { included } from './optimizer'
import { History, Overview, Optimizer, Restore } from './dashboard'
import { Setup } from './forms'
import { Modal } from './modal'
import { Guide } from './guide'
import { AppearanceMenu } from './appearance'
import { SiteNav } from './landing'
import { hasAccounts, useAccount, useLibrary } from './library'
import { sampleFrames } from './video'
import { Progress } from './progress'
import { Replays } from './replays'
import { needsReview } from './reviewQueue'
import { Duels } from './duels'
import { StatusIcon } from './status'
import { trackTrial } from './trial'
import type { Session, AimEvent } from './types'
import './style.css'
import './landing.css'
import { DetectionAudit } from './audit'
import { ReplayLibrary } from './replayLibrary'
import { Tools } from './tools'
import { Practice } from './practice'
import './insights.css'
import './practice.css'
import './reports.css'
import './features.css'
import './setupStyle.css'
import './workspace.css'
import { usePageMotion } from './motion'
import './motion.css'
import './overview.css'
import './analysis.css'
import './sessionSummary.css'
import './whyRecommendation.css'
import './sessionSearch.css'
import './player.css'
import './appearance.css'

// Kept out of the first download, since most visits don't open it.
const AccountDialog = hasAccounts
  ? lazy(() => import('./account').then((m) => ({ default: m.AccountDialog })))
  : () => null

const pages = ['Overview', 'Replays', 'Optimizer', 'Practice', 'Progress', 'History'] as const
const replayPages = ['Replays', 'Duels', 'Library'] as const
type ReplayEntry = 'review' | 'spray' | 'mistakes'
type Page = (typeof pages)[number] | (typeof replayPages)[number]
type Dialog = 'tools' | 'guide' | 'setup' | 'import' | 'run' | 'repeat' | 'edit' | 'delete' | 'account'

function SessionPicker({
  session,
  list,
  choose,
}: {
  session: Session
  list: Session[]
  choose: (session: Session) => void
}) {
  const menu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const close = (e: Event) => {
      if (menu.current && !menu.current.contains(e.target as Node)) menu.current.open = false
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('focusin', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('focusin', close)
    }
  }, [])
  return (
    <details
      className="switch"
      ref={menu}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && menu.current?.open) {
          menu.current.open = false
          menu.current.querySelector('summary')?.focus()
        }
      }}
    >
      <summary className="btn">
        <span className="truncate">{session.demo ? 'Demo session' : session.name}</span>
        <ChevronDown size={15} />
      </summary>
      <div>
        {list.map((s) => (
          <button
            key={s.id}
            onClick={() => {
              menu.current!.open = false
              menu.current?.querySelector('summary')?.focus()
              choose(s)
            }}
          >
            <span className="truncate">
              {s.name}
              <small>
                {shortDate(playedAt(s))} · {s.reviewOnly ? 'Review only' : sens(s.sensitivity) + ' sens'}
              </small>
            </span>
            {s.id === session.id && <Check className="lime" size={17} />}
          </button>
        ))}
      </div>
    </details>
  )
}

const today = () => new Date().toISOString().slice(0, 10)

function App() {
  const [page, go] = useState<Page>('Overview')
  const [dialog, show] = useState<Dialog>()
  const [opened, open] = useState<string>()
  const [demo, setDemo] = useState<Session>()
  const [entry, setEntry] = useState<ReplayEntry>()
  const [selection, select] = useState<AimEvent>()
  const [pending, ask] = useState<Session>()
  const [notice, setNotice] = useState<{ text: string; good?: boolean }>()
  const [scanning, setScanning] = useState(false)
  // The first import may save several recordings. Stay on it until it is done.
  const [welcome, setWelcome] = useState(false)
  // A shared website link always opens the homepage. The desktop app resumes the latest session.
  const [home, setHome] = useState(__WEB__)
  const [, refresh] = useState(0)
  const videos = useRef(new Map<string, File>())
  const notify = (text: string, good = false) => setNotice({ text, good })
  const { account, setAccount, ready, cloud, connect, failed } = useAccount()
  const library = useLibrary(ready, account, cloud, notify)
  const { past, settings, trial } = library
  const uid = account?.uid
  useEffect(() => {
    if (failed) notify('Could not reach your account. Reload the page to try again.')
  }, [failed])
  useEffect(() => {
    // Another player's recordings must not stay open after switching accounts.
    videos.current.clear()
    ask(undefined)
    show((dialog) => (dialog === 'account' ? dialog : undefined))
    setNotice(undefined)
    setHome(__WEB__)
    open(undefined)
    setDemo(undefined)
    setWelcome(false)
    select(undefined)
    go('Overview')
  }, [uid])

  const raw = demo ?? past.find((p) => p.id === opened) ?? (past[0] as Session | undefined)
  const s = useMemo(() => raw && included(raw), [raw])
  const pendingFlicks = useMemo(() => raw?.events.filter(needsReview) ?? [], [raw])
  const history = useMemo(() => past.map(included), [past])
  const list = useMemo(() => (s?.demo ? [s] : history), [s, history])
  const run = useMemo(() => {
    if (!trial) return
    const { steps, next } = trackTrial(trial, past)
    if (next === undefined) return
    const { sensitivity } = steps[next]
    return {
      settings: { ...trial.settings, sensitivity },
      note: `Guided test, run ${next + 1} of ${steps.length}: play at ${sens(sensitivity)}.`,
    }
  }, [trial, past])
  useEffect(() => {
    if (scanning || dialog || !ready || library.loading) return
    function help(e: KeyboardEvent) {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.repeat) return
      if (
        document.querySelector('dialog[open], .themeMenu') ||
        document.fullscreenElement ||
        (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable]'))
      )
        return
      e.preventDefault()
      show('guide')
    }
    document.addEventListener('keydown', help)
    return () => document.removeEventListener('keydown', help)
  }, [scanning, dialog, ready, library.loading])
  const close = () => show(undefined)
  function navigate(p: Page, entry?: ReplayEntry) {
    setEntry(entry)
    setHome(false)
    go(p)
    window.scrollTo(0, 0)
  }
  function reviewPending(clip = raw) {
    if (!clip || clip.demo) return
    open(clip.id)
    select(clip.events.find(needsReview))
    navigate('Replays', 'review')
  }
  function choose(next: Session, destination: Page = 'Overview') {
    if (!next.demo) open(next.id)
    select(undefined)
    navigate(destination)
  }
  function attach(session: Session, file: File) {
    videos.current.set(session.id, file)
    refresh((n) => n + 1)
  }
  function repeat(baseline: Session) {
    ask(baseline)
    show('repeat')
  }
  const retesting = dialog === 'repeat' && page === 'Practice'
  function edit(session: Session, source?: File) {
    // Always edit the latest complete record, including excluded flicks.
    const original = past.find((row) => row.id === session.id)
    if (!original) return
    if (source) videos.current.set(original.id, source)
    ask(original)
    show('edit')
  }
  async function finish(session: Session, file?: File) {
    if (session.demo) setDemo(session)
    else {
      const editing = past.some((row) => row.id === session.id)
      try {
        await library.put([session], { insertOnly: !editing })
      } catch (error) {
        if (error instanceof DOMException && error.name === 'ConstraintError')
          throw new Error('This recording is already saved in another tab. Reload to see it in History.')
        if (editing) throw new Error('Could not save changes. Your previous analysis is unchanged.')
        library.hold(session)
        notify('Local storage unavailable. This analysis is temporary.')
      }
      setDemo(undefined)
      open(session.id)
    }
    if (file) videos.current.set(session.id, file)
    setWelcome(false)
    select(undefined)
    navigate(session.demo || !session.events.length ? 'Duels' : retesting ? 'Practice' : 'Overview')
  }
  async function keep(session: Session, file: File) {
    await library.put([session], { insertOnly: true }).catch((error) => {
      if (error instanceof DOMException && error.name === 'ConstraintError')
        throw new Error('Already in History')
      throw new Error('Could not save this recording. Check storage permissions.')
    })
    videos.current.set(session.id, file)
  }
  async function revise(updated: Session) {
    if (updated.demo) return setDemo(updated)
    try {
      await library.put([updated], { eager: true })
    } catch {
      notify('Could not save your review. This change is temporary.')
    }
  }
  async function remove(session: Session) {
    try {
      await library.remove(session.id)
      videos.current.delete(session.id)
      if (session.id === s?.id) {
        open(undefined)
        select(undefined)
      }
      if (past.length === 1) navigate('Overview')
    } catch {
      notify('Could not delete the analysis. Check storage permissions.')
    }
    close()
  }
  async function restore(file: File) {
    try {
      const backup = readBackup(await file.text())
      const { added, newer } = mergeBackup(past, backup.sessions)
      if (added.length + newer.length) await library.put([...added, ...newer], { touch: false })
      if (!past.length && backup.settings) library.saveSettings(backup.settings)
      if (home && (added.length || newer.length)) navigate('History')
      const parts = [
        added.length && `${added.length} added`,
        newer.length && `${newer.length} updated`,
        backup.invalid && `${backup.invalid} damaged and skipped`,
      ].filter(Boolean)
      notify(
        parts.length
          ? `Backup restored: ${parts.join(', ')}.`
          : 'Everything in this backup is already here.',
        !backup.invalid,
      )
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not restore this backup.')
    }
  }

  const accountDialog = dialog === 'account' && (
    <Suspense>
      <AccountDialog
        account={account}
        setAccount={setAccount}
        connect={connect}
        status={library.status}
        large={library.large}
        retry={() => void library.syncNow()}
        guests={library.guests}
        adopt={library.adopt}
        unsaved={library.unsaved}
        device={() => {
          const copy = library.device(uid!)
          return {
            ...copy,
            forget() {
              videos.current.clear()
              return copy.forget()
            },
          }
        }}
        close={close}
      />
    </Suspense>
  )
  const setup = {
    existing: past,
    finish,
    keep,
    save: library.saveSettings,
    working(busy: boolean) {
      setScanning(busy)
      if (!raw) setWelcome(busy)
    },
    done(session?: Session, file?: File) {
      if (file && session) attach(session, file)
      close()
      setWelcome(false)
      if (session) {
        setDemo(undefined)
        open(session.id)
        select(undefined)
        navigate(session.events.length ? (retesting ? 'Practice' : 'Overview') : 'Duels')
      }
    },
    close,
  }
  const onLanding = home || welcome || !raw || !s
  const content = useRef<HTMLElement>(null)
  const reviewing = replayPages.some((view) => view === page)
  const view = onLanding ? 'home' : page + raw?.id
  usePageMotion(content, !ready || library.loading || (onLanding && scanning) ? '' : view)
  if (!ready || library.loading)
    return (
      <>
        <div className="loading">Loading sessions…</div>
        {accountDialog}
      </>
    )
  return (
    <>
      <div id="home" tabIndex={-1} className={onLanding ? 'topbar front' : 'topbar'}>
        <button
          className="brand"
          aria-label="Optisense"
          disabled={scanning}
          onClick={() => {
            setHome(true)
            window.scrollTo(0, 0)
          }}
        >
          <img alt="" src={mark} />
          <span>Optisense</span>
        </button>
        {onLanding ? (
          <SiteNav active={scanning} showGuide={() => show('guide')} />
        ) : (
          <nav aria-label="Dashboard">
            {pages.map((p) => (
              <button
                key={p}
                aria-current={p === (reviewing ? 'Replays' : page) ? 'page' : undefined}
                onClick={() => navigate(p)}
              >
                {p}
              </button>
            ))}
          </nav>
        )}
        <div className="utility">
          {home && raw && (
            <button className="lime" disabled={scanning} onClick={() => navigate('Overview')}>
              Dashboard
            </button>
          )}
          {!onLanding && s?.demo && (
            <button
              className="lime"
              onClick={() => {
                videos.current.delete(s.id)
                setDemo(undefined)
                select(undefined)
                navigate('Overview')
              }}
            >
              Close sample
            </button>
          )}
          <button onClick={() => show('tools')}>Tools</button>
          <button className="openSettings" onClick={() => show('setup')} aria-label="Settings">
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="M1 6h4m5 0h9M1 14h10m5 0h3" />
              <circle cx="7.5" cy="6" r="2.5" />
              <circle cx="13.5" cy="14" r="2.5" />
            </svg>
            <span>Settings</span>
          </button>
          {!onLanding && <button onClick={() => show('guide')}>Guide</button>}
          {hasAccounts && (
            <button
              className="accountButton"
              disabled={scanning}
              title={scanning ? 'Available when the scan is done' : undefined}
              onClick={() => show('account')}
            >
              {account ? (
                <>
                  <StatusIcon status={library.status} /> Account
                </>
              ) : (
                'Sign in'
              )}
            </button>
          )}
          <AppearanceMenu />
        </div>
      </div>
      <main ref={content} className={onLanding ? 'startPage' : undefined}>
        {notice && (
          <div
            className={'notice' + (notice.good ? ' good' : '')}
            role={notice.good ? 'status' : 'alert'}
          >
            {notice.text}
            <button className="icon" aria-label="Dismiss" onClick={() => setNotice(undefined)}>
              <X size={18} />
            </button>
          </div>
        )}
        {onLanding ? (
          <Setup
            {...setup}
            inline
            importing
            initial={settings}
            resume={() => {
              if (past[0]) {
                setDemo(undefined)
                choose(past[0])
              }
            }}
            showSettings={() => show('setup')}
            showGuide={() => show('guide')}
            edit={edit}
          >
            <div className="starts">
              <Restore restore={restore} className="link quiet" />
              {hasAccounts && !account && (
                <button type="button" className="link quiet" onClick={() => show('account')}>
                  Sign in to open saved history
                </button>
              )}
            </div>
          </Setup>
        ) : (
          <>
            <header>
              <div>
                <h1>
                  {page === 'Overview' ? 'Session overview' : page}
                  {s.demo && <span className="badge">Sample clip</span>}
                  {library.temporary.has(s.id) && <span className="badge">Temporary</span>}
                  {s.reviewOnly && page !== 'Progress' && <span className="badge">Review only</span>}
                </h1>
                <div className="meta">
                  {page === 'Library' || page === 'History' || page === 'Progress' ? (
                    list.length + (list.length === 1 ? ' session' : ' sessions')
                  ) : (
                    <>
                      <span>{[s.mode, s.map, s.agent].filter(Boolean).join(' · ')}</span>
                      <i />
                      {s.warmup && (
                        <>
                          <span>Warm-up {s.warmup}/10</span>
                          <i />
                        </>
                      )}
                      <span>{clock(s.duration)}</span>
                      <i />
                      <span>
                        {s.events.length} {s.events.length === 1 ? 'flick' : 'flicks'}
                        {!!s.encounters?.length &&
                          ' · ' +
                            s.encounters.length +
                            (s.encounters.length === 1 ? ' encounter' : ' encounters')}
                      </span>
                      {page === 'Overview' && !s.reviewOnly && (
                        <>
                          <i />
                          <span>
                            {s.demo && 'Example settings · '}
                            {s.dpi} DPI
                          </span>
                          <i />
                          <span>{s.polling} Hz</span>
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
              <div className="actions">
                {page !== 'Library' && page !== 'History' && page !== 'Progress' && list.length > 1 && (
                  <SessionPicker session={s} list={list} choose={(next) => choose(next, page)} />
                )}
                <button
                  className={page === 'Overview' && s.events.length ? 'btn' : 'btn primary'}
                  onClick={() => show('import')}
                >
                  <Upload size={17} /> Analyze recording
                </button>
              </div>
            </header>
            {reviewing && (
              <div className="replayPages" role="group" aria-label="Replay views">
                {replayPages.map((view) => (
                  <button key={view} aria-pressed={view === page} onClick={() => navigate(view)}>
                    {view === 'Replays' ? 'Flicks' : view}
                  </button>
                ))}
              </div>
            )}
            {!raw.events.length &&
              (page === 'Overview' || page === 'Optimizer' || page === 'Replays') && (
                <section className="notes card">
                  <h2>Targets near the crosshair</h2>
                  <p>
                    These encounters had too little measured motion to score as flicks. Review the
                    footage and mark shots in Duels.
                  </p>
                  <button className="btn" onClick={() => navigate('Duels')}>
                    Review duels
                  </button>
                </section>
              )}
            {!!raw.events.length &&
              !s.events.length &&
              (page === 'Overview' || page === 'Optimizer') && (
                <section className="notes card">
                  <h2>No flicks included</h2>
                  {pendingFlicks.length ? (
                    <>
                      <p>Check the markers before counting any uncertain flicks toward your score.</p>
                      <button className="btn primary" onClick={() => reviewPending()}>
                        Check flagged flicks
                      </button>
                    </>
                  ) : (
                    <p>Restore a flick in Replays or analyze another recording.</p>
                  )}
                  <button className="btn" onClick={() => navigate('Replays')}>
                    Review excluded flicks
                  </button>
                </section>
              )}
            {page === 'Overview' &&
              (!!s.skippedSeconds || (s.events.length > 0 && raw.events.length > s.events.length)) && (
                <div className="scanSummary">
                  {!!s.skippedSeconds && (
                    <span>{s.skippedSeconds < 1 ? '<1 s' : clock(s.skippedSeconds)} skipped</span>
                  )}
                  {s.events.length > 0 && raw.events.length > s.events.length && (
                    <button
                      className="link"
                      onClick={() => {
                        select(raw.events.find((e) => e.ignored))
                        navigate('Replays')
                      }}
                    >
                      Review excluded flicks ({raw.events.length - s.events.length})
                    </button>
                  )}
                </div>
              )}
            {page === 'Overview' && !!s.events.length && (
              <Overview
                key={s.id}
                history={list}
                choose={choose}
                trial={trial}
                pending={pendingFlicks.length}
                review={reviewPending}
                repeat={() => repeat(raw)}
                nextRun={() => show('run')}
                practice={() => navigate('Practice')}
                uid={uid}
                session={s}
                open={() => navigate('Optimizer')}
                duels={(spray) => navigate('Duels', spray ? 'spray' : undefined)}
                replay={(e, mistakes) => {
                  select(e)
                  navigate('Replays', mistakes ? 'mistakes' : undefined)
                }}
              />
            )}
            {page === 'History' && (
              <History
                detector={__DETECTOR__}
                list={s.demo ? [raw] : past}
                review={reviewPending}
                temporary={library.temporary}
                choose={choose}
                edit={edit}
                backup={() =>
                  download(
                    `optisense-backup-${today()}.json`,
                    makeBackup(past, settings),
                    'application/json',
                  )
                }
                restore={restore}
                exportCsv={() =>
                  download(`optisense-flicks-${today()}.csv`, '\uFEFF' + makeCsv(past), 'text/csv')
                }
                remove={(session) => {
                  ask(session)
                  show('delete')
                }}
              />
            )}
            {page === 'Optimizer' && !!s.events.length && (
              <Optimizer
                key={s.id}
                onOpen={choose}
                uid={uid}
                session={s}
                history={list}
                trial={trial}
                setTrial={library.saveTrial}
                start={() => show('import')}
                startRun={() => show('run')}
              />
            )}
            {page === 'Progress' && (
              <Progress
                uid={uid}
                history={list}
                choose={choose}
                video={{ getFile: (s) => videos.current.get(s.id), attach, sample: sampleFrames }}
              />
            )}
            {page === 'Library' && (
              <ReplayLibrary
                history={s.demo ? [raw] : past}
                getFile={(row) => videos.current.get(row.id)}
                attach={attach}
                open={(row, event) => {
                  if (!row.demo) open(row.id)
                  select(event)
                  navigate('Replays')
                }}
              />
            )}
            {page === 'Practice' && (
              <Practice
                uid={uid}
                repeat={repeat}
                history={s.demo ? list : past}
                key={s.id}
                session={s}
                replay={(event) => {
                  select(event)
                  navigate('Replays')
                }}
              />
            )}
            {page === 'Duels' && (
              <Duels
                key={s.id}
                startSpray={entry === 'spray'}
                session={raw}
                revise={revise}
                file={videos.current.get(s.id)}
                attach={(file) => attach(raw, file)}
                replay={() => navigate('Replays')}
              />
            )}
            {page === 'Replays' && !!raw.events.length && (
              <Replays
                key={s.id}
                startReview={entry === 'review'}
                startMistakes={entry === 'mistakes'}
                session={raw}
                revise={revise}
                initial={selection ?? s.events[0] ?? raw.events[0]}
                file={videos.current.get(s.id)}
                attach={(file) => attach(raw, file)}
              />
            )}
            {(page === 'Overview' || page === 'Duels') && !!raw.audit?.length && (
              <DetectionAudit
                key={'audit-' + page + raw.id}
                rows={raw.audit}
                omitted={raw.omittedTracks}
                file={videos.current.get(raw.id)}
                session={raw}
                revise={revise}
                open={(event) => {
                  select(event)
                  navigate('Replays')
                }}
              />
            )}
          </>
        )}
      </main>
      {(dialog === 'setup' ||
        dialog === 'import' ||
        dialog === 'run' ||
        dialog === 'repeat' ||
        dialog === 'edit') && (
        <Setup
          {...setup}
          key={dialog}
          importing={dialog !== 'setup'}
          editing={dialog === 'edit' ? pending : undefined}
          source={dialog === 'edit' && pending ? videos.current.get(pending.id) : undefined}
          edit={edit}
          initial={
            (dialog === 'run' && run?.settings) ||
            (dialog === 'repeat' && pending && cleanSettings(pending)) ||
            settings
          }
          note={
            dialog === 'run'
              ? run?.note
              : dialog === 'repeat'
                ? 'Using the setup from ' +
                  pending?.name +
                  '. Check it against the new recording. Warm-up and clip details start blank.'
                : undefined
          }
        />
      )}
      {accountDialog}
      {dialog === 'tools' && (
        <Modal title="Tools" close={close}>
          <Tools settings={settings} session={s} history={list} />
        </Modal>
      )}
      {dialog === 'guide' && <Guide close={close} />}
      {dialog === 'delete' && pending && (
        <Modal title="Delete analysis?" close={close}>
          <p>
            Remove {pending.name} from {account ? 'your history on every device' : 'local history'}? The
            original video will stay on your device.
          </p>
          <div className="actions">
            <button className="btn" onClick={close}>
              Cancel
            </button>
            <button className="btn danger" onClick={() => remove(pending)}>
              Delete analysis
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
document.querySelector<HTMLLinkElement>('link[rel=icon]')!.href = __WEB__ ? './icon.svg' : mark
// Don't restore the old dashboard's scroll position onto the homepage on reload.
if (__WEB__ && 'scrollRestoration' in history) history.scrollRestoration = 'manual'
createRoot(document.getElementById('root')!).render(<App />)
// Offline use is a bonus, so a browser that refuses it changes nothing.
if (__WEB__) navigator.serviceWorker?.register('./sw.js').catch(() => {})
