import { useState } from 'react'
import { Field, Numeric, Toggle } from './ui.jsx'

export function SaveForm({ save, children, cancel, label = 'Save changes', readOnly = false }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setSaved(false)
    try { await save(); setSaved(true) }
    catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }
  return <form onSubmit={submit} className="stack" onChange={() => setSaved(false)}>
    <fieldset className="stack" disabled={readOnly || busy}>{children}</fieldset>
    {error && <div role="alert">{error}</div>}
    {!readOnly && <div className="row">
      <button className="primary" disabled={busy}>{busy ? 'Saving…' : label}</button>
      {cancel && <button type="button" onClick={cancel}>Cancel</button>}
      {saved && <span className="green" role="status">Saved</span>}
    </div>}
  </form>
}

export function RateFields({ value, change }) {
  const set = key => next => change({ ...value, [key]: next })
  return <>
    <Toggle label="Enable rate limiting" checked={value.enabled} onChange={set('enabled')}/>
    <div className="columns">
      <Field label="Algorithm"><select value={value.algorithm} onChange={e => set('algorithm')(e.target.value)}>
        <option value="token">Token Bucket</option><option value="sliding">Sliding Window</option>
      </select></Field>
      <Field label="Group requests by"><select value={value.by} onChange={e => set('by')(e.target.value)}>
        <option value="client">Client ID or IP</option><option value="ip">IP address</option>
      </select></Field>
      {value.algorithm === 'token' ? <>
        <Numeric label="Capacity" value={value.capacity} max={1000} onChange={set('capacity')}/>
        <Numeric label="Tokens per second" value={value.refill} max={1000} onChange={set('refill')}/>
      </> : <>
        <Numeric label="Request limit" value={value.limit} max={1000} onChange={set('limit')}/>
        <Numeric label="Window (ms)" min={100} max={3600000} value={value.windowMs} onChange={set('windowMs')}/>
      </>}
    </div>
    <p>{value.algorithm === 'token' ? 'Each request spends a token. The bucket refills continuously up to capacity, allowing short bursts.'
      : 'Only accepted requests inside the trailing window count. Each request frees a slot when its timestamp expires.'}</p>
  </>
}
