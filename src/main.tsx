import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Upload, ChevronDown, X, Check } from 'lucide-react'
import mark from '../desktop/mark.svg'
import { defaults, sessions, clock, sens, shortDate } from './data'
import { included, recommend } from './optimizer'
import { History, Overview, Optimizer } from './dashboard'
import { Guide, Modal, Setup } from './forms'
import { Replays } from './replays'
import type { Session, Settings, AimEvent } from './types'
import './style.css'

const pages = ['Overview', 'Replays', 'Optimizer', 'History'] as const
type Page = (typeof pages)[number]
type Dialog = 'guide' | 'setup' | 'import' | 'edit' | 'delete'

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
        if (e.key === 'Escape') menu.current!.open = false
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
              choose(s)
              menu.current!.open = false
            }}
          >
            <span className="truncate">
              {s.name}
              <small>
                {shortDate(s.date)} · {sens(s.sensitivity)} sens
              </small>
            </span>
            {s.id === session.id && <Check className="lime" size={17} />}
          </button>
        ))}
      </div>
    </details>
  )
}

function App() {
  const [page, go] = useState<Page>('Overview')
  const [dialog, show] = useState<Dialog>()
  const [item, setItem] = useState<Session>()
  const [selection, select] = useState<AimEvent>()
  const [pending, ask] = useState<Session>()
  const [past, setPast] = useState<Session[]>([])
  const [loading, setLoading] = useState(true)
  const [notice, notify] = useState('')
  const videos = useRef(new Map<string, File>())
  const [settings, setSettings] = useState<Settings>(defaults)
  useEffect(() => {
    sessions()
      .then(setPast)
      .catch(() => notify('History unavailable. Check storage permissions.'))
      .finally(() => setLoading(false))
    try {
      const saved = localStorage.getItem('settings')
      if (saved) setSettings({ ...defaults, ...JSON.parse(saved) })
    } catch {
      notify('Settings unavailable. Using defaults.')
    }
  }, [])
  function save(next: Settings) {
    setSettings(next)
    try {
      localStorage.setItem('settings', JSON.stringify(next))
    } catch {
      notify('Could not save defaults. Settings will reset after closing.')
    }
  }
  const raw = item ?? past[0]
  const s = useMemo(() => raw && included(raw), [raw])
  const list = useMemo(() => (s?.demo ? [s] : past.map(included)), [s, past])
  const advice = useMemo(() => s && recommend(s, list), [s, list])
  const close = () => show(undefined)
  function navigate(p: Page) {
    go(p)
    window.scrollTo(0, 0)
  }
  function choose(next: Session) {
    setItem(past.find((p) => p.id === next.id) ?? next)
    select(undefined)
    navigate('Overview')
  }
  function attach(session: Session, file: File) {
    videos.current.set(session.id, file)
    setItem({ ...session })
  }
  function edit(session: Session, source?: File) {
    // History displays only included flicks. Editing needs the complete record.
    const original = past.find((row) => row.id === session.id)
    if (!original) return
    if (source) videos.current.set(original.id, source)
    ask(original)
    show('edit')
  }
  async function finish(session: Session, file?: File) {
    if (!session.demo) {
      try {
        setPast(await sessions(session))
      } catch {
        if (past.some((row) => row.id === session.id))
          throw new Error('Could not save changes. Your previous analysis is unchanged.')
        setPast([session, ...past])
        notify('Local storage unavailable. This analysis is temporary.')
      }
    }
    if (file) videos.current.set(session.id, file)
    setItem(session)
    select(undefined)
    navigate('Overview')
  }
  async function review(event: AimEvent) {
    const updated = {
      ...raw,
      events: raw.events.map((e) => (e.time === event.time ? { ...e, ignored: !e.ignored } : e)),
    }
    setItem(updated)
    if (!updated.demo) {
      setPast((prev) => prev.map((row) => (row.id === updated.id ? updated : row)))
      try {
        await sessions(updated)
      } catch {
        notify('Could not save your review. This change is temporary.')
      }
    }
  }
  async function remove(session: Session) {
    try {
      await sessions(session.id)
      videos.current.delete(session.id)
      if (session.id === s.id) {
        setItem(undefined)
        select(undefined)
      }
      const remaining = past.filter((row) => row.id !== session.id)
      setPast(remaining)
      if (!remaining.length) navigate('Overview')
    } catch {
      notify('Could not delete the analysis. Check storage permissions.')
    }
    close()
  }
  if (loading) return <div className="loading">Loading sessions…</div>
  return (
    <>
      <div className="topbar">
        <button className="brand" onClick={() => navigate('Overview')}>
          <img alt="" src={mark} />
          Optisense
        </button>
        {s && (
          <nav>
            {pages.map((p) => (
              <button key={p} aria-current={p === page ? 'page' : undefined} onClick={() => navigate(p)}>
                {p}
              </button>
            ))}
          </nav>
        )}
        <div className="utility">
          {s?.demo && (
            <button
              onClick={() => {
                videos.current.delete(s.id)
                setItem(undefined)
                select(undefined)
                navigate('Overview')
              }}
            >
              Close sample
            </button>
          )}
          <button onClick={() => show('setup')}>Settings</button>
          <button onClick={() => show('guide')}>Guide</button>
        </div>
      </div>
      <main>
        {notice && (
          <div className="notice" role="alert">
            {notice}
            <button className="icon" onClick={() => notify('')}>
              <X size={18} />
            </button>
          </div>
        )}
        {!s ? (
          <Setup
            inline
            importing
            existing={past}
            initial={settings}
            finish={finish}
            save={save}
            close={close}
          />
        ) : (
          <>
            <header>
              <div>
                <h1>
                  {page === 'Overview' ? 'Session overview' : page}
                  {s.demo && <span className="badge">Sample clip</span>}
                  {s.reviewOnly && <span className="badge">Review only</span>}
                </h1>
                <div className="meta">
                  {page === 'History' ? (
                    list.length + (list.length === 1 ? ' session' : ' sessions')
                  ) : (
                    <>
                      <span>{s.mode}</span>
                      <i />
                      <span>{clock(s.duration)}</span>
                      <i />
                      <span>
                        {s.events.length} {s.events.length === 1 ? 'flick' : 'flicks'}
                      </span>
                      <i />
                      {!s.reviewOnly && (
                        <>
                          <span>{s.dpi} DPI</span>
                          <i />
                          <span>{s.polling} Hz</span>
                          <i />
                        </>
                      )}
                      <span>
                        {s.width} × {s.height}
                      </span>
                    </>
                  )}
                </div>
              </div>
              <div className="actions">
                {page !== 'History' && list.length > 1 && (
                  <SessionPicker session={s} list={list} choose={choose} />
                )}
                <button className="btn primary" onClick={() => show('import')}>
                  <Upload size={17} /> Analyze recording
                </button>
              </div>
            </header>
            {!s.events.length && (page === 'Overview' || page === 'Optimizer') && (
              <section className="notes card">
                <h2>No flicks included</h2>
                <p>Restore a flick in Replays or analyze another recording.</p>
                <button className="btn" onClick={() => navigate('Replays')}>
                  Review excluded flicks
                </button>
              </section>
            )}
            {page === 'Overview' && !!s.events.length && (
              <Overview
                key={s.id}
                session={s}
                advice={advice}
                open={() => navigate('Optimizer')}
                replay={(e) => {
                  select(e)
                  navigate('Replays')
                }}
              />
            )}
            {page === 'History' && (
              <History
                list={list}
                choose={choose}
                edit={edit}
                remove={(session) => {
                  ask(session)
                  show('delete')
                }}
              />
            )}
            {page === 'Optimizer' && !!s.events.length && (
              <Optimizer session={s} advice={advice} history={list} start={() => show('import')} />
            )}
            {page === 'Replays' && (
              <Replays
                key={s.id}
                session={raw}
                review={review}
                initial={selection ?? s.events[0] ?? raw.events[0]}
                file={videos.current.get(s.id)}
                attach={(file) => attach(raw, file)}
              />
            )}
          </>
        )}
      </main>
      {(dialog === 'setup' || dialog === 'import' || dialog === 'edit') && (
        <Setup
          key={dialog}
          importing={dialog !== 'setup'}
          editing={dialog === 'edit' ? pending : undefined}
          source={dialog === 'edit' && pending ? videos.current.get(pending.id) : undefined}
          edit={edit}
          existing={past}
          initial={settings}
          finish={finish}
          save={save}
          close={close}
        />
      )}
      {dialog === 'guide' && <Guide close={close} />}
      {dialog === 'delete' && pending && (
        <Modal title="Delete analysis?" close={close}>
          <p>Remove {pending.name} from local history? The original video will stay on your device.</p>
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
document.querySelector<HTMLLinkElement>('link[rel=icon]')!.href = mark
createRoot(document.getElementById('root')!).render(<App />)
