import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useWorkspace } from '../context/workspace.js'
import { Title, Panel, Stat, Field, Toggle, Numeric, Table, Circuit, dateTime, number } from '../components/ui.jsx'
import { SaveForm, RateFields } from '../components/forms.jsx'

function RateEditor({ route }) {
  const { admin, config, mutate } = useWorkspace()
  const [override, setOverride] = useState(!!route?.rate)
  const [value, setValue] = useState(route?.rate ?? config.rate)
  return <SaveForm readOnly={!admin} save={() => route
    ? mutate('/routes/' + route.id, 'PUT', { rate: override ? value : null })
    : mutate('/rate-limits', 'PUT', value)}>
    {route && <Toggle label="Use a separate rule for this route" checked={override} onChange={setOverride}/>}
    {!route || override ? <RateFields value={value} change={setValue}/> : <p>This route shares the global allowance.</p>}
  </SaveForm>
}

export function RateLimits() {
  const { config, live } = useWorkspace()
  const [id, select] = useState('global')
  const route = config.routes.find(r => r.id === id)
  const scope = route?.rate ? id : 'global'
  const allowance = live.metrics.allowances[scope]
  return <>
    <Title title="Rate limiting" info="A route override replaces the global rule, even when the override is disabled."/>
    <div className="stats three">
      <Stat label="Accepted" value={number(live.metrics.accepted)} note="Passed the limiter"/>
      <Stat label="Rejected" value={number(live.metrics.rejected)} note="Blocked by the limiter"/>
      <Stat label="Remaining allowance" value={allowance ? allowance.remaining + ' / ' + allowance.limit : '—'}
        note={allowance ? 'At last decision · ' + dateTime(allowance.at) : 'No decisions for this rule'}/>
    </div>
    <Panel title="Limit policy"><div className="pad stack">
      <Field label="Scope"><select value={route?.id || 'global'} onChange={e => select(e.target.value)}>
        <option value="global">Global default</option>
        {config.routes.map(r => <option value={r.id} key={r.id}>{r.path}</option>)}
      </select></Field>
      <RateEditor route={route} key={id + JSON.stringify(route?.rate ?? config.rate)}/>
    </div></Panel>
  </>
}

function BreakerConfig() {
  const { config, admin, mutate } = useWorkspace()
  const [value, set] = useState(config.breaker)
  return <SaveForm readOnly={!admin} save={() => mutate('/circuit-breakers/settings', 'PUT', value)}>
    <div className="columns">
      <Numeric label="Failure threshold" value={value.threshold} max={100} onChange={threshold => set({ ...value, threshold })}/>
      <Numeric label="Cooldown (ms)" min={500} max={300000} value={value.cooldownMs} onChange={cooldownMs => set({ ...value, cooldownMs })}/>
    </div>
  </SaveForm>
}

function FailureControl({ node }) {
  const { mutate, report } = useWorkspace()
  const [behavior, set] = useState('error')
  const [duration, change] = useState(5000)
  const timed = ['delay', 'offline'].includes(behavior)
  const [busy, setBusy] = useState(false)
  async function apply(mode) {
    setBusy(true)
    try { await mutate('/upstreams/' + node.id + '/simulate', 'POST', { behavior: mode, ms: mode === 'normal' || !timed ? 5000 : duration }) }
    catch (e) { report(e) } finally { setBusy(false) }
  }
  return <form className="row" onSubmit={e => { e.preventDefault(); apply(behavior) }}>
    <select aria-label={'Behavior for ' + node.name} value={behavior} onChange={e => set(e.target.value)}>
      <option value="error">HTTP 500</option><option value="delay">Delay</option><option value="offline">Offline</option>
    </select>
    {timed && <input aria-label="Duration in milliseconds" type="number" min={1} max={60000} required
      value={duration} onChange={e => change(e.target.value)} title="Milliseconds"/>}
    {timed && 'ms'}<button disabled={busy}>Apply</button>
    <button disabled={busy} type="button" onClick={() => apply('normal')}>Recover</button>
  </form>
}

export function Circuits() {
  const { live, config, admin } = useWorkspace()
  return <>
    <Title title="Circuit breakers" info="Closed circuits allow traffic. Open circuits wait for cooldown. Half-open circuits admit a single probe."/>
    <Panel><Table headings={['Server', 'Circuit', 'Failures', 'Cooldown', 'Mock mode', ...(admin ? ['Local simulation'] : [])]}
      empty={!live.nodes.length && 'No upstreams'}>
      {live.nodes.map(n => <tr key={n.id}>
        <td>{n.name}</td><td><Circuit state={n.state}/></td><td>{n.failures}</td>
        <td>{n.retryAt ? Math.max(0, Math.ceil((n.retryAt - Date.now()) / 1000)) + ' s' : n.probing ? 'Probing' : '—'}</td>
        <td>{n.mode}</td>{admin && <td><FailureControl node={n}/></td>}
      </tr>)}
    </Table>
      {admin && <p className="pad">HTTP 500 and delay persist until recovery. Send requests to trigger failures and test recovery. Offline mode expires automatically.</p>}
    </Panel>
    <Panel title="Protection settings"><div className="pad"><BreakerConfig key={JSON.stringify(config.breaker)}/></div></Panel>
    <Panel title="Transition history" action={<small>{live.metrics.transitions} since startup</small>}>
      <Table headings={['Time', 'Server', 'From', 'To']} empty={!live.events.length && 'No recent state changes'}>
        {live.events.map((e, i) => <tr key={i}><td>{dateTime(e.timestamp)}</td><td>{e.upstream}</td>
          <td><Circuit state={e.previous}/></td><td><Circuit state={e.state}/></td></tr>)}
      </Table>
    </Panel>
  </>
}

function GatewaySettings() {
  const { config, admin, mutate } = useWorkspace()
  const [value, set] = useState(config.settings)
  return <SaveForm readOnly={!admin} save={() => mutate('/settings', 'PUT', value)}>
    <div className="columns">{[
      ['intervalMs', 'Health check interval (ms)', 500, 60000],
      ['healthTimeoutMs', 'Health check timeout (ms)', 50, 30000],
      ['timeoutMs', 'Default request timeout (ms)', 50, 60000],
      ['logFiles', 'Retained files per log (512 KiB each)', 1, 10]
    ].map(([key, label, min, max]) => <Numeric key={key} {...{ label, min, max }} value={value[key]} onChange={v => set({ ...value, [key]: v })}/>)}</div>
  </SaveForm>
}

export function Settings() {
  const { config, admin, theme, setTheme, mutate, report } = useWorkspace()
  return <>
    <Title title="Settings" info="GateGuard 2.0 · Local single-process API gateway"/>
    <Panel title="Gateway configuration"><div className="pad"><GatewaySettings key={JSON.stringify(config.settings)}/></div></Panel>
    <Panel title="Default rate limit" action={<Link to="/limits">All rules</Link>}>
      <div className="pad"><RateEditor key={JSON.stringify(config.rate)}/></div>
    </Panel>
    <Panel title="Appearance"><div className="pad"><Toggle label="Dark theme" checked={theme === 'dark'}
      onChange={on => setTheme(on ? 'dark' : 'light')}/></div></Panel>
    {admin && <Panel title="Reset demo configuration"><div className="pad stack">
      <p>Restore default routes, pools, limits and settings. This stops a running test. Accounts, traffic history and mock behavior are preserved.</p>
      <div><button className="danger" onClick={() => {
        if (confirm('Replace all configuration with demo defaults?')) mutate('/settings/reset', 'POST', { confirm: true }).catch(report)
      }}>Reset configuration</button></div>
    </div></Panel>}
  </>
}
