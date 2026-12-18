import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  SlidersHorizontal,
  History as HistoryIcon,
  MonitorPlay,
  Settings2,
  CircleHelp,
  Upload,
  Clock3,
  Crosshair,
  Mouse,
  ChevronDown,
  ShieldCheck,
  X,
  Check,
  ChevronsUpDown,
  Gamepad2,
} from 'lucide-react'
import mark from '../desktop/mark.svg'
import { defaults, demo, sessions, clock, sens, shortDate } from './data'
import { recommend } from './optimizer'
import { History, Overview, Optimizer } from './dashboard'
import { Guide, Modal, Setup } from './forms'
import { Replays } from './replays'
import type { Session, Settings, AimEvent } from './types'
import './style.css'

const pages = {
  Overview: LayoutDashboard,
  Replays: MonitorPlay,
  Optimizer: SlidersHorizontal,
  History: HistoryIcon,
}
type Page = keyof typeof pages
type Dialog = 'guide' | 'setup' | 'import' | 'delete'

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
        <Gamepad2 size={18} />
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
  const list = past.length ? past : demo
  const s = item ?? list[0]
  const advice = useMemo(() => recommend(s, list), [s, list])
  const close = () => show(undefined)
  function navigate(p: Page) {
    go(p)
    window.scrollTo(0, 0)
  }
  function choose(next: Session) {
    setItem(next)
    select(undefined)
    navigate('Overview')
  }
  function attach(session: Session, file: File) {
    videos.current.set(session.id, file)
    setItem({ ...session })
  }
  async function finish(session: Session, file: File) {
    try {
      setPast(await sessions(session))
    } catch {
      setPast([session, ...past])
      notify('Local storage unavailable. This analysis is temporary.')
    }
    choose(session)
    attach(session, file)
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
      <aside>
        <button className="brand" onClick={() => navigate('Overview')}>
          <img alt="" src={mark} />
          Optisense
        </button>
        <nav>
          {(Object.keys(pages) as Page[]).map((p) => {
            const Icon = pages[p]
            return (
              <button
                key={p}
                aria-label={p}
                aria-current={page === p ? 'page' : undefined}
                onClick={() => navigate(p)}
              >
                <Icon size={20} />
                <span>{p}</span>
              </button>
            )
          })}
        </nav>
        <div className="sidebottom">
          <div className="setup">
            <button onClick={() => show('setup')}>
              <Mouse size={17} /> Mouse setup <ChevronsUpDown size={15} />
            </button>
            <div>
              DPI<b>{settings.dpi}</b>
            </div>
            <div>
              Sensitivity<b>{sens(settings.sensitivity)}</b>
            </div>
            <div>
              Polling rate<b>{settings.polling} Hz</b>
            </div>
          </div>
          <nav>
            <button aria-label="Settings" onClick={() => show('setup')}>
              <Settings2 size={20} />
              <span>Settings</span>
            </button>
            <button aria-label="Guide" onClick={() => show('guide')}>
              <CircleHelp size={20} />
              <span>Guide</span>
            </button>
          </nav>
          <footer>
            <ShieldCheck size={17} /> Local processing
          </footer>
        </div>
      </aside>
      <main>
        <header>
          <div>
            <h1>
              {page === 'Overview' ? 'Session overview' : page}
              {s.demo && <span className="badge">Demo data</span>}
            </h1>
            <div className="meta">
              {page === 'History' ? (
                list.length + ' sessions'
              ) : (
                <>
                  <span>{s.mode}</span>
                  <i />
                  <span>
                    <Clock3 />
                    {clock(s.duration)}
                  </span>
                  <i />
                  <span>
                    <Crosshair />
                    {s.events.length} flicks
                  </span>
                  <i />
                  <span>
                    <Mouse />
                    {s.dpi} DPI
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="actions">
            {page !== 'History' && <SessionPicker session={s} list={list} choose={choose} />}
            <button className="btn primary" onClick={() => show('import')}>
              <Upload size={17} /> Analyze recording
            </button>
          </div>
        </header>
        {notice && (
          <div className="notice" role="alert">
            {notice}
            <button className="icon" onClick={() => notify('')}>
              <X size={18} />
            </button>
          </div>
        )}
        {page === 'Overview' && (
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
            remove={(session) => {
              ask(session)
              show('delete')
            }}
          />
        )}
        {page === 'Optimizer' && (
          <Optimizer session={s} advice={advice} history={list} start={() => show('import')} />
        )}
        {page === 'Replays' && (
          <Replays
            key={s.id}
            session={s}
            initial={selection ?? s.events[0]}
            file={videos.current.get(s.id)}
            attach={(file) => attach(s, file)}
          />
        )}
      </main>
      {(dialog === 'setup' || dialog === 'import') && (
        <Setup
          importing={dialog === 'import'}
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
