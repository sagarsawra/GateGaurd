import { useEffect, useState } from 'react'
import { RefreshCw, Trash2 } from 'lucide-react'
import { api } from '../services/api.js'
import { useWorkspace } from '../context/workspace.js'
import { SaveForm } from '../components/forms.jsx'
import { Title, Toggle, Stat, Panel, Field, Numeric, Table, IconButton, Badge, dateTime, number, ms } from '../components/ui.jsx'
import { Plot, Policy, bytes } from '../components/Performance.jsx'

function RoutePolicy({ route }) {
  const { admin, config, mutate } = useWorkspace()
  const [value, set] = useState(route.cache || { enabled: false, ttlMs: null, invalidate: [] })
  const readable = !route.protected && ['/api/products','/api/orders'].includes(route.upstreamPath) &&
    route.methods.includes('GET') && route.methods.every(m => ['GET','HEAD'].includes(m))
  const writes = route.methods.some(m => ['POST','PUT','PATCH','DELETE'].includes(m))
  const related = value.invalidate || []
  return <SaveForm readOnly={!admin || (!writes && !readable)}
    save={() => mutate('/routes/'+route.id, 'PUT', { cache: value })}>
    {readable ? <>
      <Toggle label="Cache public GET requests" checked={value.enabled} onChange={enabled => set({ ...value, enabled })}/>
      <Numeric label="Route TTL (ms)" value={value.ttlMs} min={1} max={86400000} optional
        placeholder={'Inherit · ' + config.cache.ttlMs} onChange={ttlMs => set({ ...value, ttlMs })}/>
    </> : <p>Only public, read-only products and orders routes can be cached.</p>}
    {writes && <><b>Invalidate after successful writes</b>
      {config.routes.filter(r => r.id !== route.id && !r.protected && r.methods.includes('GET')).map(r =>
        <Toggle key={r.id} label={r.path} checked={related.includes(r.id)}
          onChange={on => set({ ...value, invalidate: on ? [...related,r.id] : related.filter(id => id !== r.id) })}/>)}</>}
  </SaveForm>
}

export default function Cache() {
  const { live, config, admin, mutate, report, refresh } = useWorkspace()
  const { cache: c, history } = live.performance
  const [selected, select] = useState('')
  const [entries, setEntries] = useState()
  const [message, notify] = useState('')
  const [page, go] = useState(0)
  const [revision, reload] = useState(0)
  const route = config.routes.find(r => r.id === selected) || config.routes[0]
  const settings = config.cache
  useEffect(() => {
    const controller = new AbortController()
    const load = () => api('/cache/entries','GET',null,controller.signal).then(setEntries)
      .catch(e => { if (!controller.signal.aborted) report(e) })
    load()
    const interval = setInterval(load, 5000)
    return () => { controller.abort(); clearInterval(interval) }
  }, [revision, config.revision, c.entries])
  async function purge(path, label) {
    if (!confirm('Clear ' + label + '?')) return
    try { await mutate('/cache'+path,'DELETE'); reload(v=>v+1); notify('Cleared ' + label) }
    catch (e) { report(e) }
  }
  async function probe() {
    try {
      const response = await fetch(route.path, { credentials: 'omit', redirect: 'error' })
      await response.arrayBuffer()
      notify('Anonymous GET · ' + response.status + ' · ' + response.headers.get('x-gateguard-cache'))
      await refresh()
      reload(v => v+1)
    } catch (e) { report(e) }
  }
  const offset = Math.min(page, Math.max(0,Math.ceil((entries?.length || 0)/10)-1))
  return <>
    <Title title="Cache management" info="Public reads only. Authentication and request limits run first.">
      <Badge tone={settings.enabled ? 'green' : 'muted'}>{settings.enabled ? 'Enabled' : 'Disabled'}</Badge>
      <button onClick={() => { refresh().catch(report); reload(v=>v+1) }}><RefreshCw size={15}/>Refresh</button>
    </Title>
    {message && <div role="status" className="purple">{message}</div>}
    <div className="stats">
      <Stat label="Hit ratio" value={number(c.hitRatio)+'%'} note={c.hits+' hits · '+c.misses+' misses'}/>
      <Stat label="Payload memory" value={bytes(c.bytes)} note={c.entries+' entries · '+bytes(settings.maxBytes)+' limit'}/>
      <Stat label="Upstream calls avoided" value={c.avoided} note={c.coalesced+' coalesced · '+c.pending+' pending groups'}/>
      <Stat label="Hit / miss latency" value={ms(c.hitMs)+' / '+ms(c.missMs)} note={c.bypassed+' bypassed'}/>
    </div>
    <div className="columns">
      <Panel title="Lookups per second" action={<small>Last 60 s</small>}><Plot label="Reads" data={history} series={{ hits:'Hits',misses:'Misses' }}/></Panel>
      <Panel title="Payload utilization" action={<small>{c.evictions} evicted · {c.expirations} expired</small>}>
        <Plot label="Memory" data={history} series={{memory:'Budget used'}} domain={[0,100]} unit="%"/>
      </Panel>
    </div>
    <div className="columns">
      <Panel title="Cache settings"><div className="pad">
        <Policy key={JSON.stringify(settings)} path="/cache/settings" initial={settings} numbers={[
          ['ttlMs','Default TTL (ms)',1,86400000],['maxEntries','Entry limit',1,10000],
          ['maxBytes','Payload budget (bytes)',1,268435456],['maxResponseBytes','Response limit (bytes)',1,4194304],
          ['maxPending','Pending groups',1,256],['maxWaiters','Waiters per group',1,250]]}>
          {(data, change) => <div className="row">
            <Toggle label="Enable cache" checked={data.enabled} onChange={v => change('enabled',v)}/>
            <Toggle label="Coalesce misses" checked={data.coalescing} onChange={v => change('coalescing',v)}/>
          </div>}
        </Policy>
      </div></Panel>
      <Panel title="Route policy"><div className="pad stack">
        {route ? <>
          <Field label="Gateway route"><select value={route.id} onChange={e => select(e.target.value)}>
            {config.routes.map(r => <option key={r.id} value={r.id}>{r.path}</option>)}
          </select></Field>
          <RoutePolicy key={route.id + JSON.stringify(route.cache)} route={route}/>
          {admin && <div className="row">
            {route.enabled && !route.protected && route.methods.includes('GET') && !/[:*]/.test(route.path) &&
              <button onClick={probe}>Test public GET</button>}
            <button className="danger" onClick={() => purge('/routes/'+route.id,route.path)}>Clear route</button>
          </div>}
        </> : <p>No routes configured.</p>}
        <p>{c.failures} waiters forwarded separately. Authenticated playground requests bypass the cache.</p>
        <small>Changes to cache, route or server settings clear cached representations.</small>
      </div></Panel>
    </div>
    <Panel title="Stored responses" action={admin && <button className="danger" onClick={() => purge('', 'all entries')}>Clear all</button>}>
      <Table headings={['Entry','Route','Size','Created','Last access','TTL','Hits',...(admin ? ['Purge'] : [])]}
        empty={!entries ? 'Loading entries…' : !entries.length && 'No cached representations'}>
        {entries?.slice(offset*10,offset*10+10).map(n => <tr key={n.id}>
          <td><code>{n.id.slice(0,8)}</code></td><td>{n.route}</td><td>{bytes(n.bytes)}</td><td>{dateTime(n.created)}</td>
          <td>{dateTime(n.accessed)}</td><td>{Math.ceil(n.ttlMs/1000)} s</td><td>{n.hits}</td>
          {admin && <td><IconButton label={'Clear entry '+n.id.slice(0,8)} icon={Trash2} onClick={() => purge('/entries/'+n.id,'this entry')}/></td>}
        </tr>)}
      </Table>
      {entries?.length > 10 && <div className="pad row"><button disabled={!offset} onClick={() => go(offset-1)}>Previous</button>
        {offset+1}<button disabled={(offset+1)*10>=entries.length} onClick={() => go(offset+1)}>Next</button></div>}
    </Panel>
  </>
}
