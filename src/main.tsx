import { createRoot } from 'react-dom/client'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  ArrowLeftRight,
  CornerDownLeft,
  BadgeDollarSign,
  Bell,
  BookOpen,
  Building2,
  Check,
  ChevronDown,
  ChevronsUpDown,
  CircleHelp,
  Command,
  FileText,
  House,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MessagesSquare,
  PanelLeft,
  Plus,
  ReceiptText,
  Search,
  Users,
  Wallet,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react'
import './style.css'
import './shell.css'
import { Avatar, Modal, Empty } from './ui.tsx'
import type { Data, Page, ViewProps } from './model.ts'
import Service from './Service.tsx'
import Books from './Books.tsx'
import PropertyView from './Property.tsx'
import Rent from './Rent.tsx'
import Overview, { alerts } from './Overview.tsx'

type Menu = 'search' | 'notifications' | 'quick' | 'account' | 'help' | 'role' | 'login' | 'register'
type Link = [string, LucideIcon, Page, string?]
const pages: Record<Page, LucideIcon> = {
  Overview: LayoutDashboard,
  Properties: Building2,
  Tenants: Users,
  'Rent roll': BadgeDollarSign,
  Maintenance: Wrench,
  Messages: MessagesSquare,
  Accounting: BookOpen,
  'Rent history': ReceiptText,
  'My home': House,
}
const ownerPages: Page[] = [
  'Overview',
  'Properties',
  'Tenants',
  'Rent roll',
  'Maintenance',
  'Messages',
  'Accounting',
]
const tenantPages: Page[] = ['Overview', 'My home', 'Rent history', 'Maintenance', 'Messages']
const slugs = (page: Page) => page.toLowerCase().replace(' ', '-')
const brand = (
  <div className="brand">
    <svg className="brand-mark" viewBox="0 0 44 44" fill="none" aria-hidden="true">
      <path d="M3 20 22 4l19 16v19H3z" fill="#e7f2c9" />
      <path d="M8 22 22 10l14 12v13H8z" fill="#194537" />
      <circle cx="23" cy="22" r="5" fill="#ffbf65" />
      <path d="M6 33q11-11 32 2v3H6zM17 35q10-11 21-10v11z" fill="#e7f2c9" stroke="#194537" strokeWidth="1.6" />
    </svg>
    Isotara
  </div>
)

async function request(path: string, body?: object): Promise<{ data: Data | null; invite?: string }> {
  const r = await fetch(
    '/api/' + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  )
  if (!r.headers.get('Content-Type')?.includes('application/json'))
    throw Error('Isotara could not connect. Please retry.')
  const result = await r.json()
  if (!r.ok) throw Error(result.error || 'Could not save. Please retry.')
  return result
}
function Palette({ links, go, close }: { links: Link[]; go: ViewProps['go']; close: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const results = links.filter(([s]) => s.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 20)
  const selected = Math.min(index, results.length - 1)
  useEffect(() => {
    // The parent opens its native dialog after mount.
    const frame = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])
  useLayoutEffect(() => {
    list.current?.children[selected]?.scrollIntoView({ block:'nearest' })
  }, [selected, query])
  return (
    <div className="palette">
      <div className="palette-input">
        <Search size={18} />
        <input
          ref={input}
          type="search"
          placeholder="Find pages, people, actions or messages…"
          aria-label="Search"
          aria-controls="results"
          aria-activedescendant={selected >= 0 ? 'result-' + selected : undefined}
          aria-autocomplete="list"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setIndex(0) }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              close()
              return
            }
            if (e.nativeEvent.isComposing || !results.length) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((selected + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              go(results[selected][2], results[selected][3])
            }
          }}
        />
      </div>
      <div id="results" ref={list} role="listbox" aria-label="Search results">
        {results.map(([label, Icon, target, id], i) => (
          <button
            key={i}
            id={'result-' + i}
            className="menu-row"
            role="option"
            aria-selected={i === selected}
            tabIndex={-1}
            onMouseDown={e => e.preventDefault()}
            onMouseMove={() => setIndex(i)}
            onClick={() => go(target, id)}
          >
            <Icon size={18} />
            <span>{label}</span>
            {label !== target && <small>{target}</small>}
            {i === selected && <CornerDownLeft size={15} />}
          </button>
        ))}
      </div>
      {!results.length && <Empty title="No matches" detail="Try another name or keyword." />}
      <div className="palette-hints">
        <kbd>↑</kbd><kbd>↓</kbd> Navigate <kbd>Enter</kbd> Open <kbd>Esc</kbd> Close
      </div>
    </div>
  )
}

const initial = location.hash.slice(1)
function App() {
  const [data, setData] = useState<Data | null>()
  const [menu, setMenu] = useState<Menu | null>(
    initial === 'register' || initial === 'login' ? initial : null,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, toast] = useState('')
  const [drawer, setDrawer] = useState(false)
  const [compact, setCompact] = useState(false)
  const navigation = useRef<HTMLElement>(null)
  const mobileToggle = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  const [route, setRoute] = useState({ slug: initial, focus: '', seq: 0 })
  const generation = useRef(0)
  const activator = useRef<HTMLElement | null>(null)
  const toggle = (key: Menu | null) => {
    if (!menu && key) {
      activator.current = drawer ? mobileToggle.current :
        document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : document.querySelector('.search-trigger')
    }
    if (!key) {
      const target = activator.current
      requestAnimationFrame(() => target?.focus({ preventScroll: true }))
    }
    setMenu(key === menu ? null : key)
    setError('')
    setDrawer(false)
  }
  const go: ViewProps['go'] = (page, focus = '') => {
    const slug = slugs(page)
    if (location.hash !== '#' + slug) history.pushState(null, '', '#' + slug)
    setRoute((r) => ({ slug, focus, seq: r.seq + 1 }))
    setMenu(null)
    setDrawer(false)
    setError('')
    window.scrollTo(0, 0)
  }
  const apply = (next: Data | null) => {
    generation.current++
    setData(next)
  }
  const sign = async (path: string, body: object = {}) => {
    if (busy) return
    setBusy(true)
    setError('')
    generation.current++
    try {
      const { data } = await request(path, body)
      apply(data)
      localStorage.setItem('isotara-visited', 'yes')
      go('Overview')
      if (!data) {
        history.replaceState(null, '', '#login')
        setMenu('login')
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    async function init() {
      try {
        const result = await request('state')
        if (!result.data && !menu && !localStorage.getItem('isotara-visited')) {
          apply((await request('demo', { role: 'owner' })).data)
        } else apply(result.data)
      } catch (e) {
        setError((e as Error).message)
      }
    }
    void init()
    function pop() {
      const slug = location.hash.slice(1)
      setRoute((r) => ({ slug, focus: '', seq: r.seq + 1 }))
      setMenu(slug === 'login' || slug === 'register' ? slug : null)
      setDrawer(false)
      setError('')
    }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => toast(''), 3000)
    return () => clearTimeout(t)
  }, [message])
  useEffect(() => {
    if (!data) return
    async function refresh() {
      if (document.hidden) return
      const g = generation.current
      try {
        const { data: next } = await request('state')
        if (g !== generation.current) return
        if (next?.user.email !== data?.user.email || next?.user.role !== data?.user.role) go('Overview')
        if (JSON.stringify(next) !== JSON.stringify(data)) apply(next)
      } catch {
        toast('Connection interrupted. Retrying shortly.')
      }
    }
    const t = setInterval(refresh, 10000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [data])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') {
        setMenu(null)
        setDrawer(false)
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && data) {
        e.preventDefault()
        toggle('search')
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  })
  const act: ViewProps['act'] = async (action, success) => {
    const result = await request('action', action)
    apply(result.data)
    if (success) toast(success)
    return { invite: result.invite }
  }
  const owner = data?.user.role === 'owner'
  const nav = owner ? ownerPages : tenantPages
  const page = nav.find((p) => slugs(p) === route.slug) || 'Overview'
  useLayoutEffect(() => {
    const nav = navigation.current
    const current = nav?.querySelector<HTMLElement>('[aria-current]')
    if (!nav || !current) return
    const position = () => {
      nav.style.setProperty('--current-y', current.offsetTop + 'px')
      nav.style.setProperty('--current-height', current.offsetHeight + 'px')
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(nav)
    observer.observe(current)
    return () => observer.disconnect()
  }, [page, compact, data?.user.role, menu])
  useLayoutEffect(() => {
    if (drawer) navigation.current?.querySelector<HTMLElement>('[aria-current]')?.focus()
    else if (wasOpen.current) mobileToggle.current?.focus({ preventScroll:true })
    wasOpen.current = drawer
  }, [drawer])
  useEffect(() => {
    const desktop = matchMedia('(min-width: 961px)')
    const close = () => setDrawer(false)
    desktop.addEventListener('change', close)
    return () => desktop.removeEventListener('change', close)
  }, [])
  const registering = menu === 'register'
  useEffect(() => {
    document.title = 'Isotara · ' + (data ? page : registering ? 'Create account' : 'Sign in')
  }, [data, page, registering])
  if (data === undefined)
    return (
      <div className="loading">
        {brand}
        {error ? (
          <>
            <p>{error}</p>
            <button className="btn" onClick={() => location.reload()}>
              Retry
            </button>
          </>
        ) : (
          <div className="loader" />
        )}
      </div>
    )
  const demo = (role: 'owner' | 'tenant') => sign('demo', { role })
  if (!data || registering || menu === 'login') {
    function submit(e: FormEvent<HTMLFormElement>) {
      e.preventDefault()
      void sign(registering ? 'register' : 'login', Object.fromEntries(new FormData(e.currentTarget)))
    }
    return (
      <main className="access">
        <div className="access-panel">
          {brand}
          <form onSubmit={submit} key={String(registering)} className="stack">
            <h1>{registering ? 'Create your account' : 'Welcome back'}</h1>
            {registering && (
              <label className="field">
                Full name
                <input required autoComplete="name" name="name" maxLength={100} />
              </label>
            )}
            <label className="field">
              Email
              <input required type="email" name="email" autoComplete="email" />
            </label>
            <label className="field">
              Password
              <input
                required
                type="password"
                name="password"
                autoComplete={registering ? 'new-password' : 'current-password'}
                minLength={8}
                placeholder={registering ? 'At least 8 characters' : ''}
              />
            </label>
            {registering && (
              <label className="field">
                Tenant invitation code (optional)
                <input name="invite" autoComplete="off" />
                <span className="muted">Leave blank to create an owner workspace.</span>
              </label>
            )}
            {error && <p className="error">{error}</p>}
            <button className="btn primary" disabled={busy}>
              {registering ? 'Create account' : 'Sign in'}
              <ArrowRight />
            </button>
            <a href={registering ? '#login' : '#register'}>
              {registering ? 'Already have an account? Sign in' : 'Create an account'}
            </a>
          </form>
          <button className="btn" disabled={busy} onClick={() => (data ? go('Overview') : demo('owner'))}>
            {data ? 'Back to workspace' : 'Explore demo'}
          </button>
        </div>
      </main>
    )
  }
  const props: ViewProps = { data, go, act, toast, focus: route.focus }
  const unread = data.messages.filter((m) => !m.read && m.role !== data.user.role).length
  const notices = alerts(data)
  const quick: Link[] = owner
    ? [
        ...(data.units.some((u) => u.tenant) ? [['Record payment', Wallet, 'Rent roll', 'new'] as Link] : []),
        ['Add property', Building2, 'Properties', 'new'],
        ...(data.units.some((u) => !u.tenant) ? [['Add lease', KeyRound, 'Tenants', 'new'] as Link] : []),
        ...(data.properties.length
          ? ([
              ['Create request', Wrench, 'Maintenance', 'new'],
              ['Record expense', ReceiptText, 'Accounting', 'new'],
            ] as Link[])
          : []),
      ]
    : [
        ['Create request', Wrench, 'Maintenance', 'new'],
        ['Message owner', MessagesSquare, 'Messages', data.units[0].id],
        ['Rent passport', FileText, 'Rent history', 'passport'],
      ]
  const search: Link[] = menu !== 'search' ? [] : [
    ...nav.map((p) => [p, pages[p], p] as Link),
    ...quick,
    ...data.properties.map(
      (p) => [p.name + ' · ' + p.address, Building2, owner ? 'Properties' : 'My home', p.id] as Link,
    ),
    ...data.units
      .filter((u) => u.tenant)
      .map((u) => [u.tenant + ' · ' + u.name, Users, owner ? 'Tenants' : 'My home', u.id] as Link),
    ...data.tickets.map((t) => [t.title, Wrench, 'Maintenance', t.id] as Link),
    ...data.messages.map((m) => [m.author + ' · ' + m.text, MessagesSquare, 'Messages', m.unitId] as Link),
  ]

  const link = ([label, Icon, target, id]: Link, i: number) => (
    <button className="menu-row" key={i} onClick={() => go(target, id)}>
      <Icon size={18} />
      <span>{label}</span>
    </button>
  )
  const account = (
    <>
      <Avatar name={data.user.name} />
      <span>
        <b>{data.user.name}</b>
        <small>{data.user.demo ? 'Demo account' : data.user.email}</small>
      </span>
    </>
  )
  return (
    <div className={'app' + (drawer ? ' drawer-open' : '') + (compact ? ' compact' : '')}>
      <div className="scrim" aria-hidden="true" inert={!drawer} onClick={() => setDrawer(false)} />
      <aside id="navigation">
        <button className="drawer-close icon-btn" aria-label="Close navigation" onClick={() => setDrawer(false)}>
          <X />
        </button>
        <button aria-label="Isotara home" onClick={() => go('Overview')}>
          {brand}
        </button>
        <button className="role-picker" onClick={() => toggle(data.user.demo ? 'role' : 'account')}>
          {owner ? <Building2 size={19} /> : <House size={19} />}
          <span>{owner ? 'Owner' : 'Tenant'} workspace</span>
          <ChevronsUpDown size={16} />
        </button>
        <nav ref={navigation} aria-label="Workspace">
          {nav.map((p, i) => {
            const Icon = pages[p]
            return (
              <div key={p}>
                {(i === 0 || p === 'Accounting') && (
                  <div className="nav-hint">{i === 0 ? 'Workspace' : 'Finance'}</div>
                )}
                <button title={p} aria-current={p === page ? 'page' : undefined} onClick={() => go(p)}>
                  <Icon size={19} />
                  <span>{p}</span>
                  {p === 'Messages' && unread > 0 && <em>{unread}</em>}
                </button>
              </div>
            )
          })}
        </nav>
        <div className="aside-foot">
          {data.user.demo && (
            <button
              className="demo-jump"
              title={owner ? 'Explore tenant view' : 'Explore owner view'}
              disabled={busy}
              onClick={() => demo(owner ? 'tenant' : 'owner')}
            >
              <ArrowLeftRight size={18} />
              <span>{owner ? 'Explore tenant view' : 'Explore owner view'}</span>
              <ArrowRight size={15} />
            </button>
          )}
          <button title="Help & shortcuts" onClick={() => toggle('help')}>
            <CircleHelp size={19} />
            <span>Help & shortcuts</span>
          </button>
          <button title="Account" className="account" onClick={() => toggle('account')}>
            {account}
            <ChevronsUpDown size={17} />
          </button>
        </div>
      </aside>
      <div className="shell" inert={drawer}>
        <div className="topbar">
          <button
            className="icon-btn desktop-toggle"
            aria-label="Toggle sidebar"
            onClick={() => setCompact(!compact)}
          >
            <PanelLeft />
          </button>
          <button
            className="icon-btn mobile-toggle"
            ref={mobileToggle}
            aria-expanded={drawer}
            aria-controls="navigation"
            aria-label="Open navigation"
            onClick={() => setDrawer(!drawer)}
          >
            <Menu />
          </button>
          <b className="bar-title">{page}</b>
          <div className="bar-end">
            <button className="search-trigger" onClick={() => toggle('search')} aria-label="Search workspace">
              <Search size={17} />
              <span>Search</span>
              <kbd>
                <Command size={12} /> K
              </kbd>
            </button>
            <button
              className="icon-btn bell"
              aria-label="Notifications"
              onClick={() => toggle('notifications')}
            >
              <Bell />
              {notices.length > 0 && <i />}
            </button>
            <button className="btn primary quick" onClick={() => toggle('quick')} aria-label="Quick add">
              <Plus />
              <span>Quick add</span>
              <ChevronDown />
            </button>
          </div>
        </div>
        <main className="workspace" key={page + route.seq}>
          {page === 'Overview' ? (
            <Overview {...props} />
          ) : page === 'Messages' || page === 'Maintenance' ? (
            <Service {...props} page={page} />
          ) : page === 'Accounting' ? (
            <Books {...props} />
          ) : page === 'Rent roll' || page === 'Rent history' ? (
            <Rent {...props} />
          ) : (
            <PropertyView {...props} page={page} />
          )}
        </main>
      </div>
      {menu && (
        <Modal
          onClose={() => toggle(null)}
          title={
            {
              role: 'Switch demo workspace',
              account: 'Account',
              notifications: 'Notifications',
              help: 'Help & shortcuts',
              search: 'Search workspace',
              quick: 'Quick add',
            }[menu]
          }
        >
          {menu === 'quick' && quick.map(link)}
          {menu === 'search' && <Palette links={search} go={go} close={() => toggle(null)} />}
          {menu === 'notifications' &&
            (notices.length ? (
              notices.map(({ title, detail, icon: Icon, target, focus }, i) => (
                <button key={i} className="menu-row" onClick={() => go(target, focus)}>
                  <Icon size={18} />
                  <span>
                    {title}
                    <small>{detail}</small>
                  </span>
                </button>
              ))
            ) : (
              <Empty title="You're all caught up" />
            ))}
          {menu === 'role' && (
            <>
              <p className="muted menu-desc">
                Explore both sides of the same lease. Changes stay in this browser’s demo workspace.
              </p>
              {(['owner', 'tenant'] as const).map((role, i) => (
                <button key={role} className="menu-row" disabled={busy} onClick={() => demo(role)}>
                  {i ? <House /> : <Building2 />}
                  <span>
                    {i ? 'Tenant' : 'Owner'} workspace
                    <small>
                      {i ? 'Rent passport, requests & messages' : 'Portfolio, leases & accounting'}
                    </small>
                  </span>
                  {role === data.user.role && <Check size={18} />}
                </button>
              ))}
            </>
          )}
          {menu === 'account' && (
            <>
              <div className="account-summary">{account}</div>
              {data.user.demo && (
                <>
                  <button className="menu-row" onClick={() => toggle('role')}>
                    <ChevronsUpDown size={18} />
                    Switch demo workspace
                  </button>
                  <a className="menu-row" href="#register">
                    <KeyRound size={18} />
                    Create account
                  </a>
                  <a className="menu-row" href="#login">
                    <ArrowRight size={18} />
                    Sign in
                  </a>
                </>
              )}
              <button className="menu-row" disabled={busy} onClick={() => sign('logout')}>
                <LogOut size={18} />
                Sign out
              </button>
            </>
          )}
          {menu === 'help' && (
            <div className="stack">
              <p>
                Use ⌘ K or Ctrl K to find people, properties, conversations and quick actions. Escape closes a
                dialog.
              </p>
              {owner ? (
                <>
                  <p>
                    Open Properties to add a home and its units. Add a lease inside a unit, then invite the
                    tenant from Tenants.
                  </p>
                  <p>
                    Rent roll tracks payments against lease months. Accounting reports cash by receipt date.
                    Recording a payment never moves money.
                  </p>
                </>
              ) : (
                <p>
                  Open Rent history to review receipts, dispute a month, or download a rent passport for a
                  date range you choose.
                </p>
              )}
              {data.user.demo && (
                <>
                  <p>
                    Demo records are fictional. Create an account for an empty workspace or enter an
                    invitation code to join a lease.
                  </p>
                  <button className="btn" onClick={() => toggle('role')}>
                    Switch demo workspace
                  </button>
                </>
              )}
            </div>
          )}
          {error && <p className="error">{error}</p>}
        </Modal>
      )}
      {error && !menu && <div className="toast" role="alert">
        {error}
        <button aria-label="Dismiss" onClick={() => setError('')}><X size={16} /></button>
      </div>}
      {message && (
        <div className="toast" role="status" data-offline={message.startsWith('Connection interrupted') || undefined} key={message}>
          {message}
          <button aria-label="Dismiss" onClick={() => toast('')}>
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
