// A profile as an earlier build wrote it (`fixtures/older-profile/`), read by this one: no website changes tunnel, session or storage.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RouteStore } from '../route-store.js'
import { profilePartition, profilePartitionsToClear, profileOfPartition } from '../site-partition.js'
import { isKnownTunnel, keepTunnelKey, knownTunnels, principalOfKey, tunnelKeyOf } from '../tunnel-keys.js'

const FIXTURES = join(import.meta.dirname, 'fixtures', 'older-profile')
const ACTIVE = 'integration:https://site.example#tor'
const IDLE = 'integration:https://site.example#other'

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

function profile (installed: string | null = readFileSync(join(FIXTURES, 'installed.json'), 'utf8')): string {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-older-profile-'))
  folders.push(folder)
  copyFileSync(join(FIXTURES, 'routes.json'), join(folder, 'routes.json'))
  if (installed !== null) {
    mkdirSync(join(folder, 'integrations'))
    writeFileSync(join(folder, 'integrations', 'installed.json'), installed)
  }
  return folder
}
const written = (folder: string): Record<string, unknown> => JSON.parse(readFileSync(join(folder, 'routes.json'), 'utf8')) as Record<string, unknown>

describe('an older profile', () => {
  it('keeps every website on the tunnel it was on, in the session that holds its storage', () => {
    const store = new RouteStore(join(profile(), 'routes.json'))
    expect(Object.fromEntries(store.entries())).toEqual({ 'https://nym.example': 'nym', 'https://proxy.example': 'socks5', 'https://tor.example': 'integration', 'https://direct.example': 'off' })
    expect(['nym', 'socks5', 'integration'].map((key) => profilePartition(key, true))).toEqual(['persist:tunnel-profile', 'persist:proxy-profile', 'persist:third-party-tunnel-profile'])
    for (const key of ['nym', 'socks5', 'integration']) expect(store.apart(key), key).toHaveLength(1)
  })

  it('records once which installed tunnel the shared key stands for, and only the active one', () => {
    const folder = profile()
    new RouteStore(join(folder, 'routes.json')).entries()
    expect(written(folder).tunnels).toEqual({ integration: ACTIVE })
    expect(tunnelKeyOf(ACTIVE)).toBe('integration')
    expect(principalOfKey('integration')).toBe(ACTIVE)
    expect(tunnelKeyOf(IDLE)).toMatch(/^t-[0-9a-f]{16}$/)

    // Another tunnel switched on later is not handed the websites of the first.
    writeFileSync(join(folder, 'integrations', 'installed.json'), JSON.stringify({ version: 1, entries: [{ type: 'tunnel', state: 'on', principal: IDLE }] }))
    new RouteStore(join(folder, 'routes.json')).entries()
    expect(written(folder).tunnels).toEqual({ integration: ACTIVE })
  })

  it('records that there was none, so a tunnel switched on later keeps a key of its own', () => {
    const folder = profile(null)
    new RouteStore(join(folder, 'routes.json')).entries()
    expect(written(folder).tunnels).toEqual({})
  })

  it('records that the shared key is no tunnel\'s where tunnels are listed with none active, so none of them is handed what was kept under it', () => {
    const folder = profile(JSON.stringify({ version: 1, entries: [{ type: 'tunnel', state: 'idle', principal: IDLE }] }))
    new RouteStore(join(folder, 'routes.json')).entries()
    expect(written(folder).tunnels).toEqual({ integration: 'integration:none' })
  })

  it('writes down the first tunnel given what is kept under the shared key, so a later start gives it no other', () => {
    const folder = profile(null)
    const path = join(folder, 'routes.json')
    const store = new RouteStore(path)
    store.entries()
    store.recordShared(IDLE)
    expect(written(folder).tunnels).toEqual({ integration: IDLE })
    new RouteStore(path).recordShared(ACTIVE)
    expect(written(folder).tunnels).toEqual({ integration: IDLE })
  })

  it('writes down nothing where nothing is kept under the shared key', () => {
    const folder = profile(null)
    const path = join(folder, 'routes.json')
    writeFileSync(path, JSON.stringify({ ...written(folder), via: {}, apartIntegration: [] }))
    const store = new RouteStore(path)
    store.entries()
    store.recordShared(IDLE)
    expect(written(folder).tunnels).toEqual({})
  })

  it('asks again at the next start when the list of integrations cannot be read', () => {
    const folder = profile('not json')
    new RouteStore(join(folder, 'routes.json')).entries()
    expect(written(folder).tunnels).toBeUndefined()
  })

  it('keeps a key no tunnel answers to, and never reads it as none or as another tunnel', () => {
    const folder = profile()
    const raw = written(folder)
    writeFileSync(join(folder, 'routes.json'), JSON.stringify({ ...raw, via: { 'https://nym.example': 't-00000000000000ff', 'https://tor.example': 'off' } }))
    const store = new RouteStore(join(folder, 'routes.json'))
    expect(store.stateOf('https://nym.example')).toBe('t-00000000000000ff')
    expect(store.stateOf('https://tor.example')).toBe('unknown')
    expect(store.has('https://tor.example')).toBe(true)
    expect(principalOfKey('t-00000000000000ff')).toBeUndefined()
  })

  it('keeps the storage list of a removed tunnel, which a clear then reaches', () => {
    const folder = profile()
    const path = join(folder, 'routes.json')
    const gone = 't-00000000000000aa'
    const first = new RouteStore(path)
    first.setEntry('https://gone.example', gone)
    first.keepApart('https://gone.example', gone)
    expect(written(folder).apartIn).toEqual({ [gone]: ['https://gone.example'] })

    const again = new RouteStore(path)
    expect(again.apart(gone)).toEqual(['https://gone.example'])
    expect(knownTunnels()).toContain(gone)
    expect(isKnownTunnel(gone)).toBe(true)
    const names = profilePartitionsToClear((each) => again.apart(each).length > 0, [])
    expect(names).toContain('persist:tunnel-00000000000000aa-profile')
    expect(profileOfPartition('persist:tunnel-00000000000000aa-profile')).toBe(gone)
  })

  it('gives an earlier key to the principal it is kept for', () => {
    keepTunnelKey('integration:https://kept.example#a', 'kept')
    expect(tunnelKeyOf('integration:https://kept.example#a')).toBe('kept')
  })
})
