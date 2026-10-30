import { describe, expect, it } from 'vitest'
import { isSealed, sealProcess } from '../seal.js'
import type { SealTarget } from '../seal.js'

function target (): SealTarget & { loaded: string[] } {
  const loaded: string[] = []
  return {
    loaded,
    scope: { fetch: () => 1, WebSocket: class {}, EventSource: class {}, XMLHttpRequest: class {}, kept: 1 },
    proc: { getBuiltinModule: () => 1, binding: () => 1, _linkedBinding: () => 1, dlopen: () => 1, kept: 1 },
    loader: { _load: (request: string) => { loaded.push(request); return request } }
  }
}

describe('sealProcess', () => {
  it('removes the globals and the process doors that reach a network and leaves the rest', () => {
    const fake = target()
    expect(isSealed(fake)).toBe(false)
    sealProcess(fake)
    expect(isSealed(fake)).toBe(true)
    expect(Object.keys(fake.scope)).toEqual(['kept'])
    expect(Object.keys(fake.proc)).toEqual(['kept'])
  })

  it.each(['net', 'node:net', 'tls', 'http', 'node:https', 'http2', 'dgram', 'dns', 'node:dns/promises', 'child_process', 'node:cluster', 'worker_threads', 'inspector', 'node:inspector/promises', '_http_client', '_http_agent', '_http_server', '_tls_wrap', '_tls_common', 'electron', 'electron/main'])('refuses %s', (name) => {
    const fake = target()
    sealProcess(fake)
    expect(() => fake.loader._load(name)).toThrow('has no network')
    expect(fake.loaded).toEqual([])
  })

  it('lets any other module through, and passes the request on unchanged', () => {
    const fake = target()
    sealProcess(fake)
    expect(fake.loader._load('node:crypto')).toBe('node:crypto')
    expect(fake.loader._load('./service.js')).toBe('./service.js')
    expect(fake.loaded).toEqual(['node:crypto', './service.js'])
  })

  it('does not wrap the loader a second time', () => {
    const fake = target()
    sealProcess(fake)
    const once = fake.loader._load
    sealProcess(fake)
    expect(fake.loader._load).toBe(once)
  })

  it('is not sealed when one global is put back or the loader is untouched', () => {
    const fake = target()
    sealProcess(fake)
    fake.scope['fetch'] = () => 1
    expect(isSealed(fake)).toBe(false)
    const bare = target()
    for (const name of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']) Reflect.deleteProperty(bare.scope, name)
    for (const name of ['getBuiltinModule', 'binding', '_linkedBinding', 'dlopen']) Reflect.deleteProperty(bare.proc, name)
    expect(isSealed(bare)).toBe(false)
  })
})
