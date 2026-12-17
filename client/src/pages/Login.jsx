import { useState } from 'react'
import { ArrowRight, Eye, EyeOff, Terminal, UserRound, LockKeyhole } from 'lucide-react'
import { api } from '../services/api.js'
import { IconButton } from '../components/ui.jsx'

function Topology() {
  return <svg className="topology" viewBox="0 0 680 440" fill="none" aria-hidden="true">
    <defs>
      <pattern id="mesh" width="44" height="24" patternUnits="userSpaceOnUse">
        <path d="M0 0 44 24M44 0 0 24" stroke="#818cf8" strokeOpacity=".11"/>
        <circle cx="22" cy="12" r="1.3" fill="#9296fc" opacity=".35"/>
      </pattern>
      <linearGradient id="lid" x2=".9" y2="1"><stop stopColor="#7773ff"/><stop offset="1" stopColor="#302873"/></linearGradient>
      <linearGradient id="edge"><stop stopColor="#292559"/><stop offset=".5" stopColor="#5145d6"/><stop offset="1" stopColor="#161432"/></linearGradient>
      <radialGradient id="fade"><stop offset=".45" stopColor="white"/><stop offset="1"/></radialGradient>
      <mask id="falloff"><rect width="680" height="440" fill="url(#fade)"/></mask>
      <g id="tile" strokeLinejoin="round">
        <path d="M-120 0v18L0 84l120-66V0" fill="url(#edge)" stroke="#7977e4"/>
        <path d="M-120 0 0-66 120 0 0 66Z" fill="url(#lid)" stroke="#aaa7ff" strokeWidth="2"/>
        {[0,1,2].map(i => <circle key={i} cx={-95+9*i} cy={23+5*i} r="2" fill="#c9caff"/>)}
      </g>
    </defs>
    <rect width="680" height="440" fill="url(#mesh)" mask="url(#falloff)"/>
    <g stroke="#7777ea" strokeWidth="1.6">
      {[-1,0,1].map(i => <g key={i}>
        <path d={'M65 ' + (250+96*i) + ' h85 l85 ' + (-48*i) + ' H442 l85 ' + (48*i) + ' h62'}/>
        <circle cx="65" cy={250+96*i} r="6" fill="#242151" stroke="#b3adff"/>
        <circle cx={110+25*i} cy={250+96*i} r="3.5" fill="#eef2ff"/>
        <circle cx={555-12*i} cy={250+96*i} r="3" fill="#eef2ff"/>
        <g transform={'translate(602 ' + (242+96*i) + ') scale(.29)'}>
          <use href="#tile" y="32"/><use href="#tile"/>
        </g>
      </g>)}
    </g>
    <g transform="translate(331 236)">
      <use href="#tile" y="26"/><use href="#tile" y="-4"/><use href="#tile" y="-34"/>
      <g transform="matrix(1.24 .16 -.32 .94 0 -34)">
        <path d="M0-41 35-28v29Q35 24 0 44-35 24-35 1v-29Z" fill="#e2e5ff"/>
        <path d="m-16-2 12 12L18-13" stroke="#534bc5" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round"/>
      </g>
    </g>
  </svg>
}

export default function Login({ onLogin }) {
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try { onLogin(await api('/auth/login', 'POST', Object.fromEntries(new FormData(e.target)))) }
    catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }
  return <main className="login">
    <section className="brand-side">
      <div className="brand"><img src="/mark.svg" alt=""/>GateGuard</div>
      <Topology/>
      <div className="system-label"><i className="dot"/> Local workspace <span>v2.0</span></div>
    </section>
    <section className="form-side">
      <form onSubmit={submit} className="stack">
        <div className="eyebrow">Gateway console</div>
        <div><h1>Sign in to GateGuard</h1><p>Use your local account to access the dashboard.</p></div>
        <label>Username<div className="with-icon"><UserRound size={17}/><input required autoComplete="username" name="username" placeholder="Username"/></div></label>
        <label>Password<div className="with-icon"><LockKeyhole size={17}/><input required autoComplete="current-password"
          name="password" placeholder="Password" type={show ? 'text' : 'password'}/>
          <IconButton label={show ? 'Hide password' : 'Show password'} icon={show ? EyeOff : Eye} onClick={() => setShow(!show)}/>
        </div></label>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={17}/></button>
        <aside className="guidance"><div className="row"><Terminal size={16}/>Local demo access</div>
          <p>Find the <b>admin</b> and <b>viewer</b> passwords in <code>server/data/demo.local</code> after startup.</p></aside>
      </form>
    </section>
  </main>
}
