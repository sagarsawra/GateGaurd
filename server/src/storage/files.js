import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

export async function replace(path, data) {
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
    await rename(temp, path)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}

export async function load(dir, file, create, validate) {
  await mkdir(dir, { recursive: true })
  const path = join(dir, file)
  let raw
  try { raw = await readFile(path, 'utf8') }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  if (raw !== undefined) {
    try {
      const parsed = JSON.parse(raw)
      validate(parsed)
      return parsed
    } catch (error) {
      // Preserve the file and fail closed instead of silently re-enabling public routes.
      throw new Error('Invalid ' + file + '. ' + (error.publicMessage || 'Check the stored JSON') +
        '. Restore a valid backup or move the file aside to regenerate it.')
    }
  }
  const initial = await create()
  validate(initial)
  await replace(path, initial)
  return initial
}

export async function openConfig(dir, create, validate) {
  let value = await load(dir, 'config.json', create, validate)
  let pending = Promise.resolve()
  return {
    get value() { return value },
    update(change) {
      const operation = pending.then(async () => {
        const next = structuredClone(value)
        const result = change(next)
        validate(next)
        await replace(join(dir, 'config.json'), next)
        value = next
        return result
      })
      pending = operation.catch(() => {})
      return operation
    },
    flush: () => pending
  }
}
