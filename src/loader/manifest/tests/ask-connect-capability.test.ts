import { describe, expect, it } from 'vitest'
import { parseManifest, type ManifestResult } from '../manifest.js'

// `net.tcp.askConnect` (contracts/manifest-net.ts): true or absent, and only beside a `connect` list it adds to.

function withTcp (tcp: unknown): Record<string, unknown> {
  return { orivonApiVersion: 0, id: 'app.orivon.test', name: 'Test App', version: '1.0.0', entry: 'index.html', capabilities: { net: { tcp } } }
}

function reason (result: ManifestResult): string {
  if (result.ok) throw new Error('expected a rejection, got ok:true')
  return result.reason
}

describe('net.tcp.askConnect', () => {
  it('is read as true beside a connect list', () => {
    const result = parseManifest(withTcp({ connect: ['*:*', 'localhost:1633'], askConnect: true }))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.manifest.capabilities.net?.tcp).toEqual({ connect: ['*:*', 'localhost:1633'], askConnect: true })
  })

  it('is absent when omitted', () => {
    const result = parseManifest(withTcp({ connect: ['localhost:1633'] }))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.manifest.capabilities.net?.tcp).toEqual({ connect: ['localhost:1633'] })
  })

  it.each([false, 'true', 1, null, {}])('refuses %j: the only value is true', (value) => {
    expect(reason(parseManifest(withTcp({ connect: ['localhost:1633'], askConnect: value })))).toMatch(/askConnect/)
  })

  it('refuses it with no connect list (an empty one is refused as it always was): what is asked for at use is added to something declared', () => {
    expect(reason(parseManifest(withTcp({ askConnect: true })))).toMatch(/askConnect needs/)
    expect(reason(parseManifest(withTcp({ connect: [], askConnect: true })))).toMatch(/connect must not be empty/)
    expect(reason(parseManifest(withTcp({ listen: { local: ['1633'] }, askConnect: true })))).toMatch(/askConnect needs/)
  })
})
