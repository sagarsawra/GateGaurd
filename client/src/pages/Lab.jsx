import { useEffect, useState } from 'react'
import { Play, Square, Download } from 'lucide-react'
import { useWorkspace } from '../context/workspace.js'
import { api, download } from '../services/api.js'
import { Plot, strategies } from '../components/Performance.jsx'
import { Title, Panel, Field, Numeric, Table, Badge, Empty, dateTime, number } from '../components/ui.jsx'

const scenarios = { cache:'Cache off vs warm cache', weighted:'Round Robin vs weighted',
  least:'Round Robin vs least connections', hash:'Modulo vs consistent hashing',
  routing:'Original vs trie routing', connections:'New sockets vs keep-alive', coalescing:'Independent vs coalesced misses' }
const defaults = { mode:'cache', total:120, concurrency:10, delayMs:0, warmup:10, repetitions:3, upstreamMs:0, strategy:'ROUND_ROBIN' }

function csv(result) {
  const data = result.trials.map(({ distribution, ...trial }) => ({ ...trial, ...distribution }))
  const keys = Object.keys(data[0])
  const file = [keys.join(','), ...data.map(row => keys.map(k => JSON.stringify(row[k] ?? '')).join(','))].join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([file], { type:'text/csv' }))
  a.download = 'gateguard-trials.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href),1000)
}
const measures = { rps:'Throughput / s', minRps:'Min / s', maxRps:'Max / s', average:'Average ms', p50:'P50 ms', p95:'P95 ms', p99:'P99 ms',
  errors:'Validation errors', errorRate:'Error %', rejected:'429s', upstream:'Upstream calls', hitRatio:'Hit %', avoided:'Calls avoided',
  coalesced:'Coalesced', opened:'Sockets opened', reused:'Reused', cpuPct:'Process CPU %', rssMiB:'RSS MiB', heapMiB:'Worker heap MiB',
  addPct:'Added · moved %', removePct:'Removed · moved %', matched:'Matched', unmatched:'Unmatched', constructionMs:'Build ms', constructionBytes:'Build heap Δ B' }

function Comparison({ result }) {
  const [index, set] = useState(0)
  const groups = [...new Set(result.rows.map(r => r.group))]
  const rows = result.rows.filter(r => r.group === groups[index])
  const [base, candidate] = rows
  const valid = !base.invalid && !candidate.invalid && base.rps > 0
  const delta = 100 * (candidate.rps/base.rps - 1)
  const names = Object.keys(base.distribution || {})
  const display = rows.map(row => ({ ...row, ...row.distribution }))
  return <>
    <Panel title={scenarios[result.config.mode]} action={<div className="row">
      <button onClick={() => download(result,'gateguard-comparison')}><Download size={14}/>JSON</button>
      <button onClick={() => csv(result)}><Download size={14}/>CSV</button>
    </div>}>
      <div className="pad spread">
        <div><b>{base.total} operations per trial · {result.config.repetitions} repetitions</b>
          <small>Medians · Distribution from a representative trial · {dateTime(result.started)} · {result.environment.node}</small></div>
        {groups.length > 1 && <Field label="Route count"><select value={index} onChange={e=>set(+e.target.value)}>
          {groups.map((group,i) => <option key={group} value={i}>{group}</option>)}</select></Field>}
        {valid ? <Badge tone={delta >= 0 ? 'green' : 'red'}>{delta>0?'+':''}{number(delta)}% throughput</Badge> :
          <Badge tone="red">Invalid trial · inspect export</Badge>}
      </div>
      <div className="columns pad">
        <Plot data={display} label="Throughput" x="label" series={{rps:'Operations / second'}}/>
        {names.length ? <Plot data={display} label="Distribution" x="label" series={Object.fromEntries(names.map(n=>[n,n]))}/> :
          <Plot data={display} label="Construction" x="label" series={{ constructionMs:'Construction ms' }}/>}
      </div>
      <Table headings={['Measurement',base.label,candidate.label]}>
        {Object.entries(measures).filter(([key]) => key in base).map(([key,name]) =>
          <tr key={key}><td>{name}</td>{rows.map(r => <td key={r.label}>
            {r[key] !== 0 && Math.abs(r[key]) < .1 ? r[key].toFixed(6) : number(r[key])}
          </td>)}</tr>)}
        {names.map(name => <tr key={name}><td>{name} assignments</td>{rows.map(r => <td key={r.label}>{r.distribution[name]}</td>)}</tr>)}
      </Table>
    </Panel>
  </>
}

export default function Lab() {
  const { live, admin, report, mutate } = useWorkspace()
  const status = live.benchmark
  const [args, set] = useState(defaults)
  const [busy, setBusy] = useState(false)
  const [history, load] = useState()
  const [selected, select] = useState('')
  const running = status.state === 'running'
  const result = history?.find(r => r.id === selected) || history?.[0]
  const algorithm = ['hash','routing'].includes(args.mode)
  useEffect(() => {
    const controller = new AbortController()
    api('/benchmarks','GET',null,controller.signal).then(load).catch(e => { if (!controller.signal.aborted) report(e) })
    return () => controller.abort()
  }, [status.state,status.id])
  async function execute(action) {
    setBusy(true)
    try {
      await mutate('/benchmarks/'+action, 'POST', action === 'start' ? args : {})
      select('')
    } catch(e) { report(e) } finally { setBusy(false) }
  }
  const controls = [
    ...(args.mode === 'hash' ? [] : [['total',algorithm?'Lookups per size':'Requests per trial',1,1000]]),
    ['warmup','Warm-up count',args.mode === 'cache'?1:0,100], ['repetitions','Repetitions',1,5],
    ...(!algorithm ? [['concurrency','Concurrency',1,20],['delayMs','Request delay (ms)',0,500],
      ['upstreamMs',args.mode === 'least'?'Node 1 delay (ms)':'Upstream delay (ms)',0,500]] : [])]
  return <>
    <Title title="Performance lab" info="Compare isolated local fixtures. Your live settings and metrics stay separate.">
      <Badge tone={running?'amber':'muted'}>{status.state}</Badge>
    </Title>
    {admin && <Panel title="Experiment">
      <form className="pad stack" onSubmit={e => { e.preventDefault(); execute('start') }}>
        <fieldset className="stack" disabled={running || busy}>
          <Field label="Scenario"><select value={args.mode} onChange={e => {
            const mode = e.target.value
            set({ ...defaults,mode, total:['hash','routing'].includes(mode)?1000:120, upstreamMs:['least','coalescing'].includes(mode)?25:0 })
          }}>{Object.entries(scenarios).map(([key,name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
          <div className="filters">{controls.map(([key,label,min,max]) =>
            <Numeric key={key} {...{label,min,max}} value={args[key]} onChange={v => set({ ...args,[key]:v })}/>)}
            {['cache','connections','coalescing'].includes(args.mode) && <Field label="Load balancer"><select value={args.strategy}
              onChange={e => set({ ...args, strategy:e.target.value })}>
              {Object.entries(strategies).map(([key,name]) => <option key={key} value={key}>{name}</option>)}
            </select></Field>}
          </div>
          <small>{algorithm ? args.mode === 'hash' ? '1,000 deterministic keys · add D, then remove B · 100 virtual nodes per server.' :
            '10, 100, 1,000 and 10,000 routes · a mix of literal hits, prefix hits and misses.' :
            'GET /gateway/products · two arms per repetition · warm-up excluded · 120 second deadline.'}</small>
        </fieldset>
        <div className="row"><button className="primary" disabled={busy||running}><Play size={15}/>Run benchmark</button>
          <button type="button" disabled={busy||!running} onClick={() => execute('stop')}><Square size={14}/>Cancel</button></div>
      </form>
    </Panel>}
    {running && <Panel title={scenarios[status.config.mode]} action={<span>{status.progress}%</span>}>
      <div className="pad"><progress value={status.progress} max={100} aria-label="Benchmark progress"/></div></Panel>}
    {status.error && <p role="alert">{status.error}</p>}
    {result ? <>
      <Field label="Result history"><select value={result.id} onChange={e => select(e.target.value)}>
        {history.map(r => <option key={r.id} value={r.id}>{dateTime(r.started)} · {scenarios[r.config.mode]}</option>)}
      </select></Field>
      <Comparison key={result.id} result={result}/>
    </> : <Panel><Empty>{history ? 'No completed experiments yet' : 'Loading history…'}</Empty></Panel>}
  </>
}
