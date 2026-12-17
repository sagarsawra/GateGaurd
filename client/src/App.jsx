import { useEffect, useState } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { LayoutDashboard, Route as RouteIcon, Server, Gauge, ShieldAlert, Logs, Play,
  Zap, Settings as Gear, LogOut, PanelLeft, Moon, Sun, ChevronRight, X, Menu } from 'lucide-react'
import { Workspace } from './context/workspace.js'
import { api } from './services/api.js'
import { IconButton } from './components/ui.jsx'
import Login from './pages/Login.jsx'
import Overview from './pages/Overview.jsx'
import { RouteList, Upstreams } from './pages/Routing.jsx'
import { RateLimits, Circuits, Settings } from './pages/Policies.jsx'
import RequestLogs from './pages/RequestLogs.jsx'
import { Playground, Simulator } from './pages/Tools.jsx'
import { Layers, Network, FlaskConical } from 'lucide-react'
import Cache from './pages/Cache.jsx'
import Balancing from './pages/Balancing.jsx'
import Lab from './pages/Lab.jsx'

const pages = [
  ['/', 'Overview', LayoutDashboard, Overview, 'Monitor'],
  ['/logs', 'Request logs', Logs, RequestLogs],
  ['/routes', 'Routes', RouteIcon, RouteList, 'Gateway'],
  ['/upstreams', 'Upstreams', Server, Upstreams],
  ['/limits', 'Rate limiting', Gauge, RateLimits],
  ['/circuits', 'Circuit breakers', ShieldAlert, Circuits],
  ['/cache', 'Cache management', Layers, Cache, 'Performance'],
  ['/balancing', 'Load balancing', Network, Balancing],
  ['/lab', 'Performance lab', FlaskConical, Lab],
  ['/playground', 'API playground', Play, Playground, 'Developer', true],
  ['/simulator', 'Traffic simulator', Zap, Simulator, null, true],
  ['/settings', 'Settings', Gear, Settings, 'System']
]

export default function App() {
  const [user, setUser] = useState()
  const [theme, setTheme] = useState(localStorage.theme || 'dark')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.theme = theme
  }, [theme])
  useEffect(() => {
    const expired = () => setUser(null)
    api('/auth/me').then(setUser).catch(expired)
    window.addEventListener('expired', expired)
    return () => window.removeEventListener('expired', expired)
  }, [])
  if (user === undefined) return <main className="center">Connecting to GateGuard…</main>
  if (!user) return <Login onLogin={setUser}/>
  return <Dashboard {...{ user, theme, setTheme }} signOut={() => setUser(null)}/>
}

function Dashboard({ user, theme, setTheme, signOut }) {
  const [config, setConfig] = useState(null)
  const [live, setLive] = useState(null)
  const [online, setOnline] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3000)
    return () => clearTimeout(timer)
  }, [notice])
  const [collapsed, setCollapsed] = useState(false)
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const admin = user.role === 'ADMIN'
  const visible = pages.filter(page => admin || !page[5])
  const current = visible.find(page => page[0] === pathname)
  async function refresh() {
    const [cfg, stats] = await Promise.all([api('/config'), api('/metrics')])
    setConfig(cfg)
    setLive(stats)
  }
  async function mutate(path, method, data) {
    const result = await api(path, method, data)
    await refresh()
    if (method === 'PUT') setNotice('Configuration saved')
    return result
  }
  useEffect(() => {
    refresh().catch(e => setError(e.message))
    const source = new EventSource('/api/metrics/stream')
    source.onmessage = e => { setOnline(true); setLive(JSON.parse(e.data)) }
    source.onerror = () => {
      setOnline(false)
      api('/auth/me').catch(e => { if (e.message === 'Sign in required') signOut() })
    }
    return () => source.close()
  }, [])
  useEffect(() => {
    if (live && live.revision !== config?.revision) api('/config').then(setConfig).catch(e => setError(e.message))
  }, [live?.revision, config?.revision])
  useEffect(() => { setOpen(false); setError(''); window.scrollTo(0, 0) }, [pathname])
  useEffect(() => {
    const escape = e => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [])
  const context = { config, live, admin, mutate, refresh, theme, setTheme, report: e => setError(e.message) }
  return <Workspace.Provider value={context}>
    <div className={'shell' + (collapsed ? ' compact' : '') + (open ? ' open' : '')}>
      {open && <button className="backdrop" aria-label="Close navigation" onClick={() => setOpen(false)}/>}
      <aside className="sidebar">
        <div className="brand"><img src="/mark.svg" alt="GateGuard"/><span>GateGuard</span></div>
        <nav>{visible.map(([path, name, Icon, , group]) => <div key={path}>
          {group && <div className="group">{group}</div>}
          <NavLink to={path} title={name}><Icon size={18}/><span>{name}</span></NavLink>
        </div>)}</nav>
        <div className="profile">
          <div className="avatar">{user.username[0].toUpperCase()}</div>
          <div><b>{user.username}</b><small>{user.role}</small></div>
          <IconButton label="Sign out" icon={LogOut} onClick={() => api('/auth/logout', 'POST').then(signOut).catch(context.report)}/>
        </div>
      </aside>
      <div className="main">
        <header className="topbar spread">
          <div className="row">
            <span className="desktop"><IconButton label="Toggle sidebar" icon={PanelLeft} onClick={() => setCollapsed(!collapsed)}/></span>
            <span className="mobile"><IconButton label="Open navigation" icon={Menu} onClick={() => setOpen(true)}/></span>
            <span className="desktop">Local workspace</span><ChevronRight className="desktop" size={14}/><b>{current?.[1]}</b>
          </div>
          <div className="row"><span className={'live ' + (online ? 'green' : 'amber')}><i className="dot"/>{online ? 'Live' : 'Reconnecting'}</span>
            <IconButton label="Switch theme" icon={theme === 'dark' ? Sun : Moon} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}/>
          </div>
        </header>
        <main className="content stack">
          {notice && <div role="status" className="save-notice">{notice}</div>}
          {error && <div role="alert" className="spread">{error}<IconButton label="Dismiss" icon={X} onClick={() => setError('')}/></div>}
          {!!live?.dropped && <div role="alert">{live.dropped} log entries could not be written to disk.</div>}
          {config && live ? <Routes>{visible.map(([path, , , Page]) => <Route key={path} path={path} element={<Page/>}/>)}
            <Route path="*" element={<Navigate to="/" replace/>}/></Routes> : <p>Connecting to gateway…</p>}
        </main>
      </div>
    </div>
  </Workspace.Provider>
}
