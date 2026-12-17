import { useEffect, useRef } from 'react'
import { X, Inbox } from 'lucide-react'

export const number = n => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })
export const ms = n => n == null ? '—' : number(n) + ' ms'
export const time = t => t ? new Date(t).toLocaleTimeString([], { hour12: false }) : '—'
export const dateTime = t => t ? new Date(t).toLocaleString() : '—'
export const pct = (part, total) => +((part || 0) * 100 / (total || 1)).toFixed(1)

export function Title({ title, info, children }) {
  return <header className="title"><div><h1>{title}</h1><p>{info}</p></div><div className="row">{children}</div></header>
}
export function Panel({ title, action, children, className = '' }) {
  return <section className={'panel ' + className}>
    {title && <div className="panel-title"><h2>{title}</h2>{action}</div>}
    {children}
  </section>
}
export function Badge({ children, tone = 'muted' }) {
  return <span className={'badge ' + tone}>{children}</span>
}
export function Status({ code }) {
  return <Badge tone={code < 400 ? 'green' : code < 500 ? 'amber' : 'red'}>{code}</Badge>
}
export function Circuit({ state }) {
  return <Badge tone={state === 'CLOSED' ? 'green' : state === 'OPEN' ? 'red' : 'amber'}>{state}</Badge>
}
export function Empty({ children }) {
  return <div className="empty"><Inbox size={24}/><span>{children}</span></div>
}
export function Stat({ label, value, icon: Icon, tone = 'purple', note }) {
  return <div className="stat panel"><div className="spread"><span>{label}</span>{Icon && <Icon className={tone} size={17}/>}</div>
    <strong>{value}</strong>{note && <small>{note}</small>}</div>
}
export function Field({ label, children }) {
  return <label className="field"><span>{label}</span>{children}</label>
}
export function Numeric({ label, value, onChange, min = 1, max, optional = false, placeholder }) {
  return <Field label={label}><input type="number" min={min} max={max} required={!optional} value={value ?? ''}
    placeholder={placeholder} onChange={e => onChange(e.target.value === '' ? null : Number(e.target.value))}/></Field>
}
export function Toggle({ label, checked, onChange, disabled }) {
  return <label className="toggle"><input type="checkbox" checked={checked} disabled={disabled}
    onChange={e => onChange(e.target.checked)}/><span>{label}</span></label>
}
export function IconButton({ label, icon: Icon, ...props }) {
  return <button type="button" className="icon" title={label} aria-label={label} {...props}><Icon size={17}/></button>
}
export function Dialog({ title, close, children }) {
  const ref = useRef()
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} onCancel={close} aria-label={title}>
    <div className="spread"><h2>{title}</h2><IconButton label="Close" icon={X} onClick={close}/></div>
    {children}
  </dialog>
}
export function Table({ headings, children, empty }) {
  return <div className="table-wrap"><table><thead><tr>{headings.map(h => <th key={h}>{h}</th>)}</tr></thead>
    <tbody>{children}</tbody></table>{empty && <Empty>{empty}</Empty>}</div>
}
export function Requests({ rows, inspect }) {
  return <Table headings={['Time', 'Method', 'Gateway path', 'Status', 'Upstream', 'Latency', ...(inspect ? ['Limit', 'Details'] : [])]}
    empty={!rows.length && 'No requests in this view'}>
    {rows.map(r => <tr key={r.id}><td title={dateTime(r.timestamp)}>{time(r.timestamp)}</td>
      <td><b className="method">{r.method}</b></td><td><code>{r.path}</code></td><td><Status code={r.status}/></td>
      <td>{r.upstream || '—'}</td><td>{ms(r.latency)}</td>
      {inspect && <><td>{r.decision}</td><td><button className="text" onClick={() => inspect(r)}>Inspect</button></td></>}</tr>)}
  </Table>
}
