export function requireCondition(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status, publicMessage: message })
}

export function fields(obj, names) {
  requireCondition(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).every(key => names.includes(key)), 'Unexpected fields')
}

export function integer(value, min, max, name) {
  requireCondition(Number.isInteger(value) && value >= min && value <= max,
    name + ' must be an integer from ' + min + ' to ' + max)
}

export function choice(value, list, name) {
  requireCondition(list.includes(value), 'Invalid ' + name)
}
