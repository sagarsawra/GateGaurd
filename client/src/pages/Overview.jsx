import { Area, AreaChart, ResponsiveContainer, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts'
import { Link } from 'react-router-dom'
import { Activity, ArrowUpRight, CheckCircle2, Gauge, ShieldBan, Play } from 'lucide-react'
import { useWorkspace } from '../context/workspace.js'
import { Panel, Title, Stat, Requests, Circuit, time, number, ms, pct, Empty } from '../components/ui.jsx'

function Timeline({ series, latency = false }) {
  const key = latency ? 'latency' : 'requests'
  const color = latency ? '#2dd4bf' : '#818cf8'
  return <Panel title={latency ? 'Response latency' : 'Request traffic'}
    action={<small>{latency ? 'Average · ms' : 'Requests / sec'}</small>}>
    <div className="chart">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={series} margin={{ top: 10, right: 18, left: -18, bottom: 0 }}>
          <defs><linearGradient id={key} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity=".3"/><stop offset="100%" stopColor={color} stopOpacity=".01"/>
          </linearGradient></defs>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4"/>
          <XAxis dataKey="time" tickFormatter={time} minTickGap={30} tickMargin={10} axisLine={false} tickLine={false}/>
          <YAxis allowDecimals={latency} width={62} axisLine={false} tickLine={false}/>
          <Tooltip labelFormatter={time} contentStyle={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8 }}/>
          <Area type="linear" dataKey={key} stroke={color} strokeWidth={2} fill={'url(#' + key + ')'} isAnimationActive={false}
            dot={latency ? { r: 2, fill: color } : false} connectNulls={false}/>
        </AreaChart>
      </ResponsiveContainer>
    </div>
  </Panel>
}

export default function Overview() {
  const { live, admin } = useWorkspace()
  const { metrics: m, nodes, series, recent } = live
  const healthy = nodes.filter(n => n.enabled && n.health.healthy).length
  return <>
    <Title title="Overview" info="Totals since startup and the last 60 seconds of gateway traffic.">
      {admin && <Link className="button primary" to="/playground"><Play size={15}/>Send request</Link>}
    </Title>
    <div className="stats">
      <Stat label="Total requests" value={number(m.total)} icon={Activity} note={m.rps + ' req/s · ' + m.active + ' active'}/>
      <Stat label="Successful" value={number(m.successful)} icon={CheckCircle2} tone="green" note={number(m.failed) + ' failed · ' + number(m.errorRate) + '% errors'}/>
      <Stat label="Rate limited" value={number(m.blocked)} icon={ShieldBan} tone="amber" note={pct(m.blocked, m.total) + '% of traffic'}/>
      <Stat label="Average latency" value={ms(m.average)} icon={Gauge} tone="teal" note={'P95 ' + ms(m.p95) + ' · P99 ' + ms(m.p99)}/>
    </div>
    <div className="columns"><Timeline series={series}/><Timeline series={series} latency/></div>
    <div className="columns">
      <Panel title="HTTP status" action={<small>Median latency {ms(m.p50)}</small>}>
        <div className="pad stack slim">{!m.total && <Empty>Waiting for gateway traffic</Empty>}
          {Object.entries(m.status).map(([code, count]) => <div className="distribution" key={code}>
            <b className={code < 400 ? 'green' : code < 500 ? 'amber' : 'red'}>{code}</b>
            <progress max={m.total} value={count} aria-label={'Status ' + code}/><span>{number(count)} · {pct(count, m.total)}%</span>
          </div>)}
          {!!m.total && <div className="row">{Object.entries(m.methods).map(([key, count]) => <small key={key}>{key} {number(count)}</small>)}</div>}
        </div>
      </Panel>
      <Panel title="Upstream health" action={<small>{healthy} / {nodes.length} enabled &amp; healthy</small>}>
        <div className="pad stack slim">{nodes.map(n => <div key={n.id} className="spread">
          <div className="row"><i className={'dot ' + (!n.enabled ? 'muted' : n.health.healthy ? 'green' : 'red')}/><code>{n.name}</code></div>
          <div className="row"><small>{!n.enabled ? 'Disabled' : !n.health.healthy ? 'Offline' : ms(n.health.latency)}</small><Circuit state={n.state}/></div>
        </div>)}{!nodes.length && <Empty>No configured servers</Empty>}</div>
      </Panel>
    </div>
    <Panel title="Recent requests" action={<Link to="/logs">All logs <ArrowUpRight size={15}/></Link>}><Requests rows={recent}/></Panel>
  </>
}
