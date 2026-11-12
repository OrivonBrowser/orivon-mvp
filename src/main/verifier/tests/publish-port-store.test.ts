import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PUBLISH_PORT_FILE, portStoreIn } from '../publish-port-store.js'

const folders: string[] = []
const folder = (): string => { const made = mkdtempSync(join(tmpdir(), 'orivon-port-store-')); folders.push(made); return made }
afterEach(() => { for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true }) })

describe('the port kept for a profile', () => {
  it('reads nothing before one was written, and what was written after', () => {
    const where = folder()
    const store = portStoreIn(where)
    expect(store.read()).toBeUndefined()
    store.write(51_234)
    expect(store.read()).toBe(51_234)
    expect(portStoreIn(where).read()).toBe(51_234)
    expect(JSON.parse(readFileSync(join(where, PUBLISH_PORT_FILE), 'utf8'))).toEqual({ version: 1, port: 51_234 })
  })

  it.each(['not json', '[]', '{"version":2,"port":51234}', '{"version":1,"port":"51234"}', '{"version":1}', 'x'.repeat(5000)])('reads %j as no port', (text) => {
    const where = folder()
    writeFileSync(join(where, PUBLISH_PORT_FILE), text)
    expect(portStoreIn(where).read()).toBeUndefined()
  })

  it('writes over a file it cannot read', () => {
    const where = folder()
    writeFileSync(join(where, PUBLISH_PORT_FILE), 'broken')
    const store = portStoreIn(where)
    store.write(50_000)
    expect(store.read()).toBe(50_000)
  })
})
