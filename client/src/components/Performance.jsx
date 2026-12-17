import { useState } from 'react'
import { Area, AreaChart, Bar, BarChart, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import { Empty, Numeric, time } from './ui.jsx'
import { useWorkspace } from '../context/workspace.js'
import { SaveForm } from './forms.jsx'

export const strategies = { ROUND_ROBIN: 'Round Robin', WEIGHTED_ROUND_ROBIN: 'Weighted Round Robin',
  LEAST_CONNECTIONS: 'Least Connections', CONSISTENT_HASHING: 'Consistent Hashing' }
export const bytes = value => value >= 1048576 ? (value/1048576).toFixed(2)+' MiB' :
  value >= 1024 ? (value/1024).toFixed(1)+' KiB' : value + ' B'

const colors = ['#818cf8','#2dd4bf','#fbbf24','#f87171']
export function Plot({ data, series, x = 'time', label, unit = '', domain }) {
  if (!data.length) return <Empty>No samples yet</Empty>
  const line = x === 'time'
  const Chart = line ? AreaChart : BarChart
  const Shape = line ? Area : Bar
  return <div className="chart" aria-label={label} role="img">
    <ResponsiveContainer width="100%" height="100%">
      <Chart data={data} margin={{ left: 0, right: 14, top: 12 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4"/>
        <XAxis dataKey={x} tickFormatter={line ? time : undefined} minTickGap={22} axisLine={false} tickLine={false}/>
        <YAxis width={55} tickLine={false} axisLine={false} domain={domain} unit={unit}/>
        <Tooltip labelFormatter={line ? time : undefined} cursor={{ fill: 'var(--soft)' }}
          contentStyle={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8 }}/>
        <Legend/>
        {Object.entries(series).map(([key,name], i) => <Shape key={key} dataKey={key} name={name} maxBarSize={56}
          stroke={colors[i]} fill={colors[i]} fillOpacity={line ? .14 : .85} isAnimationActive={false}/>)}
      </Chart>
    </ResponsiveContainer>
  </div>
}

export function Policy({ initial, path, numbers, children }) {
  const { mutate, admin } = useWorkspace()
  const [data, set] = useState(initial)
  const change = (key, value) => set(prev => ({ ...prev, [key]: value }))
  return <SaveForm save={() => mutate(path,'PUT',data)} readOnly={!admin}>
    {children?.(data, change)}
    <div className="columns">
      {numbers.map(([key,label,min,max]) => <Numeric key={key} {...{ label,min,max }} value={data[key]}
        onChange={value => change(key,value)}/>)}
    </div>
  </SaveForm>
}
