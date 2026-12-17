export class IndexedMinHeap {
  items = []
  indices = new Map()
  constructor(compare = (a, b) => a - b) { this.compare = compare }
  size() { return this.items.length }
  contains(id) { return this.indices.has(id) }
  peek() { return this.items[0] ?? null }
  clear() { this.items.length = 0; this.indices.clear() }
  less(i, j) { return this.compare(this.items[i].priority, this.items[j].priority) < 0 }
  swap(i, j) {
    const a = this.items[i], b = this.items[j]
    this.items[i] = b
    this.items[j] = a
    this.indices.set(a.id, j)
    this.indices.set(b.id, i)
  }
  repair(i) {
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2)
      if (!this.less(i, parent)) break
      this.swap(i, parent)
      i = parent
    }
    while (2*i + 1 < this.size()) {
      let child = 2*i + 1
      if (child + 1 < this.size() && this.less(child + 1, child)) child++
      if (!this.less(child, i)) break
      this.swap(i, child)
      i = child
    }
  }
  insert(id, priority, value) {
    if (this.contains(id)) throw new Error('Duplicate heap id')
    this.indices.set(id, this.size())
    this.items.push({ id, priority, value })
    this.repair(this.size() - 1)
  }
  updatePriority(id, priority) {
    const index = this.indices.get(id)
    if (index === undefined) return false
    this.items[index].priority = priority
    this.repair(index)
    return true
  }
  extractMin() { return this.size() ? this.remove(this.peek().id) : null }
  remove(id) {
    const index = this.indices.get(id)
    if (index === undefined) return null
    this.swap(index, this.size() - 1)
    const removed = this.items.pop()
    this.indices.delete(id)
    if (index < this.size()) this.repair(index)
    return removed
  }
}
