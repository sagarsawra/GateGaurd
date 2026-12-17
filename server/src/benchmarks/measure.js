import { percentile } from '../services/metrics.js'

export function begin() {
  const memory = process.memoryUsage()
  const cpu = process.cpuUsage()
  const start = performance.now()
  return (times, extra) => {
    const durationMs = performance.now() - start
    const used = process.cpuUsage(cpu)
    const after = process.memoryUsage()
    const cpuMs = (used.user + used.system) / 1000
    const sorted = times.sort((a,b) => a-b)
    return { durationMs, cpuMs, cpuPct: 100 * cpuMs / durationMs, rssMiB: after.rss / 2**20,
      heapDelta: after.heapUsed - memory.heapUsed, heapMiB: after.heapUsed / 2**20,
      total: times.length, rps: 1000 * times.length / durationMs,
      average: sorted.reduce((sum,n) => sum + n, 0) / times.length,
      p50: percentile(sorted,.5), p95: percentile(sorted,.95), p99: percentile(sorted,.99), ...extra }
  }
}
function median(values) {
  const sorted = [...values].sort((a,b) => a-b)
  return (sorted[Math.floor((values.length - 1)/2)] + sorted[Math.floor(values.length/2)]) / 2
}
export function summarize(trials) {
  const rows = []
  for (const trial of trials) {
    const { label, group } = trial
    if (rows.some(row => row.label === label && row.group === group)) continue
    const samples = trials.filter(t => t.label === label && t.group === group)
    const row = { label, group }
    for (const [key, value] of Object.entries(trial)) {
      if (typeof value === 'number') row[key] = median(samples.map(t => t[key]))
    }
    const rates = samples.map(t => t.rps)
    Object.assign(row, { minRps: Math.min(...rates), maxRps: Math.max(...rates),
      invalid: samples.some(t => t.errors || t.rejected) })
    if (trial.distribution) {
      // A single observed split keeps totals exact even if per-server medians do not add up.
      const typical = samples.reduce((best,t) =>
        Math.abs(t.rps-row.rps) < Math.abs(best.rps-row.rps) ? t : best)
      row.distribution = typical.distribution
    }
    rows.push(row)
  }
  return rows
}
