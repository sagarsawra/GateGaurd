import { useState } from 'react'
import { Download, Send, Play, Square } from 'lucide-react'
import { useWorkspace } from '../context/workspace.js'
import { Title, Panel, Stat, Status, Empty, Numeric, Field, ms, number } from '../components/ui.jsx'
import { download } from '../services/api.js'

function ObjectEditor({ label, value, change, rows }) {
  return <Field label={label}><textarea spellCheck={false} rows={rows} value={value} onChange={e => change(e.target.value)}/></Field>
}
function parseObject(raw) {
  const object = JSON.parse(raw)
  if (!object || Array.isArray(object) || typeof object !== 'object') throw new Error('Enter a JSON object')
  return object
}
function safeMethods(route) {
  return route.methods.filter(m => m === 'GET' || m === 'HEAD' || (m === 'POST' && route.upstreamPath === '/api/echo'))
}
function useTarget(test = false) {
  const { config } = useWorkspace()
  const routes = config.routes.filter(r => r.enabled && (!test || safeMethods(r).length))
  const [id, select] = useState('')
  const [verb, choose] = useState('')
  const route = routes.find(r => r.id === id) || routes[0]
  if (!route) return {}
  const methods = test ? safeMethods(route) : route.methods
  const method = methods.includes(verb) ? verb : route.upstreamPath === '/api/echo' && methods.includes('POST') ? 'POST' : methods[0]
  const picker = <div className="columns">
    <Field label="Method"><select value={method} onChange={e => choose(e.target.value)}>{methods.map(m => <option key={m}>{m}</option>)}</select></Field>
    <Field label="Gateway route"><select value={route.id} onChange={e => { select(e.target.value); choose('') }}>
      {routes.map(r => <option key={r.id} value={r.id}>{r.path}</option>)}
    </select></Field>
  </div>
  return { route, method, picker }
}

export function Playground() {
  const { route, method, picker } = useTarget()
  const [query, setQuery] = useState('{}')
  const [headers, setHeaders] = useState('{ "X-Demo-Trace": "playground" }')
  const [body, setBody] = useState('{ "message": "Hello, GateGuard" }')
  const [result, show] = useState()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [values, setValues] = useState({})
  const sendBody = !['GET', 'HEAD', 'OPTIONS'].includes(method)
  async function send(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    show(null)
    try {
      const params = new URLSearchParams(parseObject(query)).toString()
      const extra = parseObject(headers)
      if (Object.keys(extra).some(k => !['accept', 'x-demo-trace', 'accept-language'].includes(k.toLowerCase())))
        throw new Error('Use only the permitted headers listed below.')
      if (sendBody) JSON.parse(body)
      const start = performance.now()
      const path = route.path.split('/').map(part => part === '*' || part.startsWith(':') ? values[part] || 'example' : part).join('/')
      if (!/^\/gateway(?:\/[\w-]+)+$/.test(path)) throw new Error('Use simple path segments')
      const response = await fetch(path + (params ? '?' + params : ''), { method, redirect: 'error', cache: 'no-store',
        headers: { ...extra, 'X-GateGuard': 'dashboard', 'Content-Type': 'application/json' },
        body: sendBody ? body : undefined })
      let text = await response.text()
      const latency = performance.now() - start
      if (text && response.headers.get('content-type')?.includes('application/json')) text = JSON.stringify(JSON.parse(text), null, 2)
      show({ status: response.status, server: response.headers.get('x-upstream'), latency,
        headers: Object.fromEntries(response.headers), body: text })
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }
  return <>
    <Title title="API playground" info="Send a real gateway request using your signed-in identity."/>
    {!route ? <Empty>Enable a gateway route first</Empty> : <div className="columns">
      <Panel title="Request"><form className="pad stack" onSubmit={send}>
        {picker}
        {route.path.split('/').filter(part => part === '*' || part.startsWith(':')).map(part =>
          <Field label={'Path value for '+part} key={part}><input value={values[part] || ''} placeholder="example"
            pattern={part === '*' ? '[a-zA-Z0-9_\\-]+(/[a-zA-Z0-9_\\-]+)*' : '[a-zA-Z0-9_\\-]+'}
            onChange={e => setValues({...values,[part]:e.target.value})}/></Field>)}
        <ObjectEditor label="Query parameters · JSON" value={query} change={setQuery} rows={3}/>
        <ObjectEditor label="Headers · JSON" value={headers} change={setHeaders} rows={3}/>
        <small>Allowed headers include Accept, Accept-Language and X-Demo-Trace.</small>
        {sendBody && <ObjectEditor label="Request body · JSON" value={body} change={setBody} rows={6}/>}
        {error && <div role="alert">{error}</div>}
        <button disabled={busy} className="primary"><Send size={15}/>{busy ? 'Sending…' : 'Send request'}</button>
      </form></Panel>
      <Panel title="Response">{!result ? <Empty>{busy ? 'Waiting for response' : 'Send a request to see its response'}</Empty> :
        <div className="pad stack">
          <div className="row"><Status code={result.status}/><code>{result.server || 'Gateway'}</code><span>{ms(result.latency)}</span></div>
          <h2>Body</h2><pre>{result.body || 'Empty response'}</pre>
          <h2>Headers</h2><pre>{JSON.stringify(result.headers, null, 2)}</pre>
        </div>}
      </Panel>
    </div>}
  </>
}

export function Simulator() {
  const { live, mutate, report } = useWorkspace()
  const { route, method, picker } = useTarget(true)
  const [values, set] = useState({ total: 100, concurrency: 5, delayMs: 25 })
  const [busy, setBusy] = useState(false)
  const run = live.simulator
  const running = run.state === 'running'
  async function execute(action) {
    setBusy(true)
    try { await mutate('/simulator/' + action, 'POST', action === 'start' ? { ...values, method, routeId: route.id } : {}) }
    catch (e) { report(e) }
    finally { setBusy(false) }
  }
  return <>
    <Title title="Traffic simulator" info="One local run at a time, with up to 1,000 requests and 20 workers.">
      {run.state !== 'idle' && !running && <button onClick={() => download(run, 'gateguard-run')}><Download size={15}/>Export results</button>}
    </Title>
    <Panel title="Test parameters">
      <form className="pad stack" onSubmit={e => { e.preventDefault(); execute('start') }}>
        <fieldset className="stack" disabled={running || busy}>{picker || <p>No compatible routes enabled.</p>}
          <div className="stats three">{[['total','Requests',1,1000],['concurrency','Concurrency',1,20],['delayMs','Delay per worker (ms)',0,2000]]
            .map(([key,label,min,max]) => <Numeric key={key} {...{label,min,max}} value={values[key]} onChange={v => set({ ...values, [key]: v })}/>)}</div>
        </fieldset>
        <div className="row">
          <button disabled={running || !route || busy} className="primary"><Play size={15}/>Start run</button>
          <button disabled={!running || busy} type="button" onClick={() => execute('stop')}><Square size={14}/>Stop</button>
        </div>
      </form>
    </Panel>
    {run.state !== 'idle' && <>
      <Panel title={run.method + ' ' + run.path} action={<small>{run.state} · {run.completed} / {run.total}</small>}>
        <div className="pad stack">
          <progress aria-label="Run progress" value={run.completed} max={run.total}/>
          <div className="row">{Object.entries(run.distribution).map(([name, count]) => <code key={name}>{name} · {count}</code>)}</div>
        </div>
      </Panel>
      <div className="stats">
        <Stat label="Successful" value={run.successful} note={run.failed + ' failed'}/>
        <Stat label="Blocked" value={run.blocked}/>
        <Stat label="Requests / sec" value={number(run.rps)}/>
        <Stat label="Average latency" value={ms(run.average)} note={'P95 ' + ms(run.p95)}/>
      </div>
    </>}
  </>
}
