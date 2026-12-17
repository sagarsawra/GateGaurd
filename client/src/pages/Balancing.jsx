import { useState } from 'react'
import { useWorkspace } from '../context/workspace.js'
import { Plot, strategies, Policy } from '../components/Performance.jsx'
import { Title, Panel, Numeric, Field, Table, Circuit, Badge, Toggle, ms, pct, Empty } from '../components/ui.jsx'
import { SaveForm } from '../components/forms.jsx'

const notes = {
  ROUND_ROBIN: ['Cycles through eligible nodes. Best for equal servers. Predictable shares, insensitive to service time.', 'O(n) lookup · O(1) cursor'],
  WEIGHTED_ROUND_ROBIN: ['Adds each weight and charges the winner the total. Smooth shares for mixed capacities. Requires tuning.', 'O(n) time and space'],
  LEAST_CONNECTIONS: ['Picks the fewest active requests. Adapts to slow nodes, but count alone misses request cost.', 'O(1) peek · O(log n) update · O(n) space'],
  CONSISTENT_HASHING: ['Finds the next virtual node for a verified identity or peer IP. Stable affinity, with possible hot keys.', 'O(log v + skipped) lookup · O(v) space']
}

function Editor({ policy, members }) {
  const { admin, mutate } = useWorkspace()
  const [strategy, select] = useState(policy.strategy)
  const [count, setCount] = useState(policy.virtualNodes)
  const [weights, set] = useState(Object.fromEntries(members.map(n => [n.id,n.weight])))
  return <SaveForm readOnly={!admin} save={() => mutate('/load-balancers/' + encodeURIComponent(policy.pool),
    'PUT', { strategy, virtualNodes: count, weights })}>
    <div className="columns">{Object.entries(notes).map(([id, [description, cost]]) =>
      <label key={id} className={'strategy stack slim' + (strategy === id ? ' selected' : '')}>
        <span className="row"><input type="radio" name="strategy" value={id} checked={strategy === id} onChange={() => select(id)}/>
          <b>{strategies[id]}</b></span>
        <p>{description}</p><small>{cost}</small>
      </label>)}</div>
    <div className="filters">{members.map(n => <Numeric key={n.id} label={n.name+' weight'} max={1000} value={weights[n.id]}
      onChange={v => set({ ...weights, [n.id]:v })}/>)}
      <Numeric label="Virtual nodes per server" max={500} value={count} onChange={setCount}/>
    </div>
    <small>Weights apply to weighted scheduling. Virtual nodes apply to hashing. Here n counts servers and v counts ring positions.</small>
  </SaveForm>
}

export default function Balancing() {
  const { config, live } = useWorkspace()
  const [pool, select] = useState('')
  const policy = config.balancers.find(p => p.pool === pool) || config.balancers[0]
  const nodes = live.nodes.filter(n => n.pool === policy?.pool)
  const members = config.upstreams.filter(n => n.pool === policy?.pool)
  const total = nodes.reduce((sum,n) => sum + n.requests,0)
  const sockets = live.performance.connections
  return <>
    <Title title="Load balancing" info="Each pool schedules eligible upstreams independently.">
      {policy && <select aria-label="Upstream pool" value={policy.pool} onChange={e => select(e.target.value)}>
        {config.balancers.map(p => <option key={p.pool}>{p.pool}</option>)}
      </select>}
    </Title>
    {policy ? <>
      <Panel title={'Strategy · '+policy.pool} action={<Badge tone="green">{strategies[policy.strategy]} active</Badge>}>
        <div className="pad"><Editor key={JSON.stringify([policy,members])} {...{policy,members}}/></div>
      </Panel>
      <div className="columns">
        <Panel title="Traffic distribution" action={<small>Since startup</small>}>
          <Plot label="Distribution" data={nodes} x="name" series={{requests:'Assignments'}}/>
        </Panel>
        <Panel title="Active requests"><Plot label="Load" data={nodes} x="name" series={{active:'In flight'}}/></Panel>
      </div>
      <Panel><Table headings={['Server','Health','Weight','Active','Assigned','Traffic','Mean','Failures','Circuit']}>
        {nodes.map(n => <tr key={n.id}><td>{n.name}</td><td>{!n.enabled ? 'Disabled' : n.health.healthy ? 'Healthy' : 'Offline'}</td>
          <td>{n.weight}</td><td>{n.active}</td><td>{n.requests}</td><td>{pct(n.requests,total)}%</td>
          <td>{ms(n.avgMs)}</td><td>{n.failed}</td><td><Circuit state={n.state}/></td></tr>)}
      </Table></Panel>
    </> : <Empty>Add an upstream to configure a pool</Empty>}
    <Panel title="HTTP connection pool" action={<small>{sockets.opened} opened · {sockets.reused} reused · {sockets.active} active · {sockets.idle} idle · {sockets.queued} queued</small>}>
      <div className="pad">
        <Policy key={JSON.stringify(config.connections)} initial={config.connections} path="/performance/connections/settings"
          numbers={[['maxSockets','Sockets per server',1,256],['maxTotalSockets','Total sockets',3,768],
            ['maxFreeSockets','Idle sockets per server',1,256],['timeoutMs','Socket timeout (ms)',100,60000]]}>
          {(data, change) => <Toggle label="Keep-alive" checked={data.keepAlive} onChange={v => change('keepAlive',v)}/>}
        </Policy>
      </div>
    </Panel>
  </>
}
