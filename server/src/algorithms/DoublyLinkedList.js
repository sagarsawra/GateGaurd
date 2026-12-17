export class DoublyLinkedList {
  head = { prev: null }
  tail = { next: null }

  constructor() {
    this.head.next = this.tail
    this.tail.prev = this.head
  }
  prepend(node) {
    node.prev = this.head
    node.next = this.head.next
    node.next.prev = node
    this.head.next = node
  }
  remove(node) {
    node.prev.next = node.next
    node.next.prev = node.prev
    node.prev = node.next = null
  }
  promote(node) {
    if (node.prev === this.head) return
    this.remove(node)
    this.prepend(node)
  }
  last() {
    return this.tail.prev === this.head ? null : this.tail.prev
  }
}
