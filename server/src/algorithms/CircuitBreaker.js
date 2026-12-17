export class CircuitBreaker {
  state = 'CLOSED'
  failures = 0
  epoch = 0
  retryAt = 0
  probing = false

  constructor(settings, onTransition = () => {}, clock = Date.now) {
    this.settings = settings
    this.onTransition = onTransition
    this.clock = clock
  }
  transition(next) {
    const previous = this.state
    this.state = next
    this.epoch++
    this.probing = false
    this.retryAt = next === 'OPEN' ? this.clock() + this.settings.cooldownMs : 0
    this.onTransition({ previous, state: next, timestamp: new Date(this.clock()).toISOString() })
  }
  eligible() {
    if (this.state === 'OPEN' && this.clock() >= this.retryAt) this.transition('HALF_OPEN')
    return this.state !== 'OPEN' && !this.probing
  }
  acquire() {
    if (!this.eligible()) return null
    this.probing = this.state === 'HALF_OPEN'
    const epoch = this.epoch
    let done = false
    return success => {
      // Late responses from a previous generation cannot close a newly opened circuit.
      if (done || this.epoch !== epoch) return
      done = true
      this.probing = false
      if (success === null) return
      if (success) {
        this.failures = 0
        if (this.state === 'HALF_OPEN') this.transition('CLOSED')
      } else {
        this.failures++
        if (this.state === 'HALF_OPEN' || this.failures >= this.settings.threshold) this.transition('OPEN')
      }
    }
  }
}
