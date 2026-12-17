import { requireCondition } from '../utils/validate.js'

function branch() { return { literal: new Map() } }
const noParams = Object.freeze(Object.create(null))
function pattern(path) {
  requireCondition(typeof path === 'string' && path.length <= 128 &&
    /^\/gateway(?:\/(?:[\w-]+|:[a-zA-Z_]\w*|\*))+$/.test(path), 'Invalid route pattern')
  const parts = path.slice(1).split('/')
  const names = parts.filter(p => p.startsWith(':'))
  requireCondition(!parts.slice(0,-1).includes('*') && new Set(names).size === names.length,
    'Use unique parameters and a terminal wildcard')
  return parts
}

export function validPath(path) {
  return path.length <= 256 && /^\/gateway(?:\/[\w-]+)+\/?$/.test(path)
}

// Original filter and sort retained as a literal-only differential reference.
export function originalMatch(routes, path) {
  return routes.filter(item => item.path === path || path.startsWith(item.path + '/'))
    .sort((a,b) => b.path.length - a.path.length)[0]
}

export class RouteTrie {
  hasPatterns = false
  root = branch()
  routes = new Map()
  constructor(routes = []) {
    for (const route of routes) this.insert(route)
  }
  insert(route) {
    const parts = pattern(route.path)
    let node = this.root
    for (const part of parts) {
      if (part === '*') node = node.star ??= branch()
      else if (part.startsWith(':')) node = node.param ??= branch()
      else {
        if (!node.literal.has(part)) node.literal.set(part, branch())
        node = node.literal.get(part)
      }
    }
    requireCondition(!node.route && !this.routes.has(route.id), 'Ambiguous or duplicate route', 409)
    if (/[:*]/.test(route.path)) this.hasPatterns = true
    node.route = route
    this.routes.set(route.id, route)
  }
  // Build a replacement before publishing it so failed edits keep the previous tree.
  update(route) {
    const next = new Map(this.routes)
    next.set(route.id, route)
    Object.assign(this, new RouteTrie(next.values()))
  }
  delete(id) {
    if (!this.routes.has(id)) return false
    const next = new Map(this.routes)
    next.delete(id)
    Object.assign(this, new RouteTrie(next.values()))
    return true
  }
  match(path, method) {
    if (!validPath(path)) return null
    return this.matchValid(path, method)
  }
  matchValid(path, method) {
    // Literal-only trees need neither branch exploration nor capture allocation.
    if (!this.hasPatterns) {
      let node = this.root, route
      for (let i = 1; i < path.length;) {
        const slash = path.indexOf('/', i)
        node = node.literal.get(path.slice(i, slash < 0 ? path.length : slash))
        if (!node) break
        if (node.route) route = node.route
        if (slash < 0) break
        i = slash + 1
      }
      return route ? { route, params: noParams, suffix: path.slice(route.path.length),
        allowed: !method || route.methods.includes(method) } : null
    }
    const parts = path.replace(/\/$/, '').slice(1).split('/')
    let route, depth = 0
    // DFS visits literal, then parameter, then star. Equal-depth matches keep the first.
    function visit(node, index) {
      if (!node) return
      if (node.route && index > depth) { route = node.route; depth = index }
      if (index === parts.length) return
      visit(node.literal.get(parts[index]), index + 1)
      visit(node.param, index + 1)
      visit(node.star, index + 1)
    }
    visit(this.root, 0)
    if (!route) return null
    const params = Object.create(null)
    const segments = route.path.slice(1).split('/')
    const forwarded = []
    for (const [i, part] of segments.entries()) {
      if (part.startsWith(':')) {
        params[part.slice(1)] = parts[i]
        forwarded.push(parts[i])
      } else if (part === '*') {
        params['*'] = parts.slice(i).join('/')
        forwarded.push(params['*'])
      }
    }
    if (segments.at(-1) !== '*') forwarded.push(...parts.slice(depth))
    const suffix = (forwarded.length ? '/' + forwarded.join('/') : '') + (path.endsWith('/') ? '/' : '')
    return { route, params, suffix, allowed: !method || route.methods.includes(method) }
  }
}
