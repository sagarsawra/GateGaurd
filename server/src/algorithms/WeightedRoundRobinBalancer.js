export class WeightedRoundRobinBalancer {
  scores = new Map()
  membership = []

  select(members, eligible = () => true) {
    let best, total = 0
    const next = this.scores
    if (this.membership.length !== members.length ||
        members.some((n,i) => n.id !== this.membership[i].id || n.weight !== this.membership[i].weight)) {
      next.clear()
      this.membership = members.map(({ id, weight }) => ({ id, weight }))
    }
    for (const member of members) {
      const { weight, id } = member
      if (!Number.isInteger(weight) || weight < 1 || weight > 1000) throw new RangeError('Invalid weight')
      if (!eligible(member)) { next.delete(id); continue }
      const score = (this.scores.get(id) || 0) + weight
      next.set(id, score)
      total += weight
      if (!best || score > next.get(best.id)) best = member
    }
    if (best) next.set(best.id, next.get(best.id) - total)
    return best ?? null
  }
}
