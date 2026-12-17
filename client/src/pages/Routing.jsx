import { useState } from 'react'
import { Plus, Pencil, Trash2, Power } from 'lucide-react'
import { useWorkspace } from '../context/workspace.js'
import { Title, Panel, Badge, Dialog, Table, Field, Toggle, Numeric, IconButton, Circuit, ms, pct, time, dateTime, Empty } from '../components/ui.jsx'
import { RateFields, SaveForm } from '../components/forms.jsx'

function Actions({ item, section, edit }) {
  const { mutate, admin, report } = useWorkspace()
  const path = '/' + section + '/' + item.id
  const name = item.path || item.name
  if (!admin) return null
  return <div className="row slim">
    <IconButton label={'Edit ' + name} icon={Pencil} onClick={() => edit(item)}/>
    <IconButton label={(item.enabled ? 'Disable ' : 'Enable ') + name} icon={Power}
      onClick={() => mutate(path, 'PUT', { enabled: !item.enabled }).catch(report)}/>
    <IconButton label={'Delete ' + name} icon={Trash2} onClick={() => {
      if (confirm('Delete ' + name + '? This may interrupt routing.')) mutate(path, 'DELETE').catch(report)
    }}/>
  </div>
}

function Editor({ initial, section, close }) {
  const { config, mutate } = useWorkspace()
  const [item, set] = useState(initial)
  const update = (key, value) => set(current => ({ ...current, [key]: value }))
  const bind = key => ({ value: item[key], onChange: e => update(key, e.target.value) })
  const route = section === 'routes'
  const title = (item.id ? 'Edit ' : 'Add ') + (route ? 'route' : 'upstream')
  const ports = config.ports.filter(port => !config.upstreams.some(u => u.id !== item.id && u.port === port))
  async function save() {
    await mutate('/' + section + (item.id ? '/' + item.id : ''), item.id ? 'PUT' : 'POST', item)
    close()
  }
  return <Dialog title={title} close={close}><SaveForm save={save} cancel={close}>
    {route ? <>
      <Field label="Gateway path"><input required maxLength={128} {...bind('path')}/></Field>
      <small>Use a literal path, a named segment like /:id or a terminal /* wildcard. Captures pass to the upstream.</small>
      <Field label="Upstream path"><select {...bind('upstreamPath')}>{config.destinations.map(d => <option key={d}>{d}</option>)}</select></Field>
      <div className="row">{config.methods.map(method =>
        <Toggle key={method} checked={item.methods.includes(method)} label={method} onChange={on =>
          update('methods', on ? [...item.methods, method] : item.methods.filter(m => m !== method))}/>)}</div>
      <Toggle label="Require authentication" checked={item.protected} onChange={v => update('protected', v)}/>
      <Numeric label="Request timeout (ms)" optional min={50} max={60000} placeholder={'Default · ' + config.settings.timeoutMs}
        value={item.timeoutMs} onChange={v => update('timeoutMs', v)}/>
    </> : <>
      <Field label="Server name"><input required maxLength={32} {...bind('name')}/></Field>
      <Field label="Approved localhost port"><select value={item.port} onChange={e => update('port', Number(e.target.value))}>
        {ports.map(port => <option key={port}>{port}</option>)}</select></Field>
    </>}
    <Field label="Pool name"><input required list="pools" maxLength={40} {...bind('pool')}/></Field>
    <datalist id="pools">{[...new Set(config.upstreams.map(u => u.pool))].map(p => <option key={p}>{p}</option>)}</datalist>
    {route && !config.upstreams.some(u => u.pool === item.pool) && <small className="amber">No servers assigned to this pool.</small>}
    <Toggle label="Enabled" checked={item.enabled} onChange={v => update('enabled', v)}/>
    {route && <>
      <Toggle label="Override the global rate limit" checked={!!item.rate} onChange={v => update('rate', v ? config.rate : null)}/>
      {item.rate && <RateFields value={item.rate} change={v => update('rate', v)}/>}
    </>}
  </SaveForm></Dialog>
}

export function RouteList() {
  const { config, admin } = useWorkspace()
  const [editing, edit] = useState(null)
  const newRoute = () => edit({ path: '/gateway/', upstreamPath: config.destinations[0], pool: config.upstreams[0]?.pool || 'Core',
    enabled: true, methods: ['GET'], protected: false, timeoutMs: null, rate: null })
  return <>
    <Title title="Routes" info="The longest matching path wins, including disabled routes.">
      {admin && <button className="primary" onClick={newRoute}><Plus size={16}/>Add route</button>}
    </Title>
    <Panel><Table headings={['Gateway path', 'Methods', 'Pool', 'Access', 'Rate limit', 'Status', ...(admin ? ['Actions'] : [])]}
      empty={!config.routes.length && 'No configured routes'}>
      {config.routes.map(r => <tr key={r.id}>
        <td><code>{r.path}</code><small>→ {r.upstreamPath} · {r.timeoutMs || config.settings.timeoutMs} ms</small></td>
        <td className="wrap">{r.methods.join(' · ')}</td><td>{r.pool}</td><td>{r.protected ? 'Protected' : 'Public'}</td>
        <td>{!r.rate ? 'Global' : !r.rate.enabled ? 'Off' : r.rate.algorithm === 'token' ? 'Token Bucket' : 'Sliding Window'}</td>
        <td><Badge tone={r.enabled ? 'green' : 'muted'}>{r.enabled ? 'Enabled' : 'Disabled'}</Badge></td>
        {admin && <td><Actions section="routes" item={r} edit={edit}/></td>}
      </tr>)}
    </Table></Panel>
    {editing && <Editor initial={editing} section="routes" close={() => edit(null)}/>}
  </>
}

export function Upstreams() {
  const { live, config, admin } = useWorkspace()
  const [editing, edit] = useState(null)
  const available = config.ports.find(p => !config.upstreams.some(n => n.port === p))
  const total = live.nodes.reduce((sum, n) => sum + n.requests, 0)
  return <>
    <Title title="Upstreams" info="Each pool uses its selected load balancing strategy.">
      {admin && <button className="primary" disabled={!available}
        onClick={() => edit({ enabled: true, name: '', pool: 'Core', port: available })}><Plus size={16}/>Add upstream</button>}
    </Title>
    {admin && !available && <small>All approved ports are assigned. Remove a server to reuse its port.</small>}
    <Panel><Table headings={['Server', 'Pool', 'Health', 'Circuit', 'Check / Avg', 'Requests', 'Last check', ...(admin ? ['Actions'] : [])]}
      empty={!live.nodes.length && 'No configured upstreams'}>
      {live.nodes.map(n => <tr key={n.id}>
        <td><b>{n.name}</b><small>{n.address}</small></td><td>{n.pool}</td>
        <td><Badge tone={!n.enabled ? 'muted' : n.health.healthy ? 'green' : 'red'}>
          {!n.enabled ? 'Disabled' : n.health.healthy ? 'Healthy' : 'Offline'}</Badge>
          <small>{n.health.status ?? 'No response'} · {n.health.failures} failed</small></td>
        <td><Circuit state={n.state}/></td><td>{ms(n.health.latency)} / {ms(n.avgMs)}</td>
        <td>{n.requests}<small>{n.active} active</small></td><td>{time(n.health.checked)}<small>Last OK {time(n.health.success)}</small></td>
        {admin && <td><Actions section="upstreams" item={{ id: n.id, name: n.name, port: n.port, enabled: n.enabled, pool: n.pool }} edit={edit}/></td>}
      </tr>)}
    </Table></Panel>
    <Panel title="Request distribution" action={<small>{total} assignments</small>}>
      <div className="pad stack">{live.nodes.map(n => <div className="distribution" key={n.id}>
        <span title={dateTime(n.health.checked)}>{n.name}</span><progress aria-label={n.name} value={n.requests} max={total || 1}/>
        <span>{pct(n.requests, total)}%</span>
      </div>)}{!live.nodes.length && <Empty>No assignments</Empty>}</div>
    </Panel>
    {editing && <Editor initial={editing} section="upstreams" close={() => edit(null)}/>}
  </>
}
