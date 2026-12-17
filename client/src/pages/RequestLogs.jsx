import { useEffect, useState } from 'react'
import { Download, RefreshCw } from 'lucide-react'
import { useWorkspace } from '../context/workspace.js'
import { api } from '../services/api.js'
import { Title, Panel, Field, Requests, Dialog, IconButton } from '../components/ui.jsx'

export default function RequestLogs() {
  const { config, live } = useWorkspace()
  const [filters, setFilters] = useState({})
  const [page, go] = useState(1)
  const [data, setData] = useState({ total: 0, rows: [] })
  const [entry, inspect] = useState(null)
  const [refresh, reload] = useState(0)
  const [error, setError] = useState('')
  const params = new URLSearchParams(filters)
  for (const key of ['from', 'to']) {
    if (filters[key]) params.set(key, new Date(filters[key]).toISOString())
  }
  const query = params.toString()
  const bind = key => ({ value: filters[key] || '', onChange: e => {
    go(1)
    setFilters({ ...filters, [key]: e.target.value })
  } })
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => {
      api('/logs?' + query + '&page=' + page, 'GET', null, controller.signal)
        .then(result => { setData(result); setError('') })
        .catch(e => { if (!controller.signal.aborted) setError(e.message) })
    }, 150)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query, page, refresh, live.metrics.total])
  return <>
    <Title title="Request logs" info="Search the latest 5,000 requests. Exports include all filtered rows.">
      {['csv', 'json'].map(format => <a key={format} className="button" download href={'/api/logs/export?format=' + format + '&' + query}>
        <Download size={15}/>{format.toUpperCase()}</a>)}
    </Title>
    <Panel>
      <div className="filters pad">
        <Field label="Search"><input placeholder="Path, ID, status…" type="search" maxLength={128} {...bind('q')}/></Field>
        <Field label="Status"><input list="statuses" placeholder="e.g. 2xx" {...bind('status')}/></Field>
        <datalist id="statuses">{['2xx','3xx','4xx','5xx','429','503'].map(s => <option key={s}>{s}</option>)}</datalist>
        <Field label="Method"><select {...bind('method')}><option value="">All</option>{config.methods.map(m => <option key={m}>{m}</option>)}</select></Field>
        <Field label="Upstream"><input placeholder="All" list="nodes" {...bind('upstream')}/></Field>
        <datalist id="nodes">{config.upstreams.map(u => <option key={u.id}>{u.name}</option>)}</datalist>
        <Field label="From"><input type="datetime-local" {...bind('from')}/></Field>
        <Field label="To"><input type="datetime-local" {...bind('to')}/></Field>
      </div>
      {error ? <p role="alert" className="pad">{error}</p> : <Requests rows={data.rows} inspect={inspect}/>}
      <div className="spread pad">
        <div className="row"><span>{data.total} results</span><IconButton label="Refresh" icon={RefreshCw} onClick={() => reload(refresh+1)}/></div>
        <div className="row"><button disabled={page === 1} onClick={() => go(page-1)}>Previous</button>
          {page} / {Math.max(1, Math.ceil(data.total / 20))}
          <button disabled={page * 20 >= data.total} onClick={() => go(page+1)}>Next</button></div>
      </div>
    </Panel>
    {entry && <Dialog title="Request details" close={() => inspect(null)}><pre>{JSON.stringify(entry, null, 2)}</pre></Dialog>}
  </>
}
