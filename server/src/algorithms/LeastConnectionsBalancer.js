import { IndexedMinHeap } from './IndexedMinHeap.js'

export class LeastConnectionsBalancer {
  heap = new IndexedMinHeap((a,b) => a.active - b.active || a.last - b.last || a.id.localeCompare(b.id))

  update(node, eligible) {
    if (!eligible) return this.heap.remove(node.id)
    // Snapshot the priority. The node itself is mutable while a request is in flight.
    const priority = { active: node.active, last: node.lastSelection, id: node.id }
    if (!this.heap.updatePriority(node.id, priority)) this.heap.insert(node.id, priority, node)
  }
  select(eligible = () => true) {
    while (this.heap.size()) {
      const node = this.heap.peek().value
      if (eligible(node)) return node
      this.heap.extractMin()
    }
    return null
  }
}
