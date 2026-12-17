export async function api(path, method = 'GET', data, signal) {
  const response = await fetch('/api' + path, {
    method, signal, redirect: 'error',
    headers: { 'X-GateGuard': 'dashboard', ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined
  })
  const body = await response.json().catch(() => ({}))
  if (response.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('expired'))
  if (!response.ok) throw new Error(body.error || 'Request failed (' + response.status + ')')
  return body
}

export function download(data, name) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  link.download = name + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
