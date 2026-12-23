import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Session } from 'electron'
import { describe, expect, it, vi } from 'vitest'

const held = vi.hoisted(() => ({ sessions: [] as unknown[], holds: [] as Array<(details: unknown) => unknown> }))
const tabs = vi.hoisted(() => ({ created: [] as Array<(event: unknown, contents: unknown) => void> }))
vi.mock('electron', () => ({ app: { on: (_name: string, listener: (event: unknown, contents: unknown) => void) => { tabs.created.push(listener) } } }))
vi.mock('../../sessions/web-request-owner.js', () => ({
  webRequestOwnerFor: (target: unknown) => ({ holdBeforeRequest: (hold: (details: unknown) => unknown) => { held.sessions.push(target); held.holds.push(hold) } })
}))
const registry = vi.hoisted(() => ({ entries: [] as unknown[] }))
vi.mock('../registry-runner.js', () => ({ readRegistry: () => registry.entries }))

const { armFirstPageHold, firstPageHold } = await import('../first-page-hold-runner.js')

const dir = mkdtempSync(join(tmpdir(), 'orivon-hold-'))
writeFileSync(join(dir, 'bundled-extensions.json'), JSON.stringify([{ package: 'orivon.extensions', declaration: 'blocker', sha256: 'a'.repeat(64), file: 'blocker.crx', name: 'Blocker', readyWhenListening: 'onResponseStarted' }]))
const bundled = (enabled: boolean): unknown => ({ enabled, source: { kind: 'bundled', folder: 'blocker' } })
const added = (enabled: boolean): unknown => ({ enabled, path: '/profile/extensions/slot', source: { kind: 'site', declarationId: 'blocker', hash: 'a'.repeat(64) } })

function armed (entries: unknown[], seeds: boolean): boolean {
  registry.entries = entries
  held.sessions = []
  armFirstPageHold({ extensions: { on: () => {} } } as unknown as Session, '/profile', dir, seeds)
  return held.sessions.length === 1
}

describe('armFirstPageHold', () => {
  it('holds nothing where the blocker is switched off, removed or was never there', () => {
    expect(armed([bundled(false)], false)).toBe(false)
    expect(armed([], false)).toBe(false)
  })

  it('holds for a blocker that is on, and for a new profile about to get it', () => {
    expect(armed([bundled(true)], false)).toBe(true)
    expect(armed([added(true)], false)).toBe(true)
    expect(armed([], true)).toBe(true)
  })

  it('waits for the blocker a new profile is given while the start runs, and for no other extension', () => {
    // What the tests above expected and never loaded is still awaited.
    firstPageHold.loadingEnded()
    registry.entries = []
    const installing = armFirstPageHold({ extensions: { on: () => {} } } as unknown as Session, '/profile', dir, true)
    installing({ ...(added(true) as object), source: { kind: 'site', declarationId: 'other', hash: 'a'.repeat(64) } } as never)
    expect(firstPageHold.wait()).toBeUndefined()
    installing(added(true) as never)
    expect(firstPageHold.wait()).toBeInstanceOf(Promise)
    firstPageHold.loadingEnded()
    expect(firstPageHold.wait()).toBeUndefined()
  })

  it('holds the blocker\'s own fetches until a web page of its session is whole, and no other extension\'s', async () => {
    registry.entries = [bundled(true)]
    held.holds = []
    tabs.created = []
    let loaded: (event: unknown, extension: unknown) => void = () => {}
    const target = { extensions: { on: (name: string, listener: typeof loaded) => { if (name === 'extension-loaded') loaded = listener } } }
    armFirstPageHold(target as unknown as Session, '/profile', dir, false)
    loaded({}, { path: join(dir, 'extensions', 'blocker'), id: 'abc' })
    const from = (page: string): unknown => ({ url: 'https://lists.example/list.txt', resourceType: 'xhr', webContents: { isDestroyed: () => false, getURL: () => page } })
    const hold = held.holds[0] ?? (() => undefined)
    expect(hold(from('chrome-extension://other/background.html'))).toBeUndefined()
    const waiting = hold(from('chrome-extension://abc/background.html'))
    expect(waiting).toBeInstanceOf(Promise)

    let finished: () => void = () => {}
    const loadWhole = (url: string): void => {
      tabs.created[0]?.({}, { getType: () => 'window', session: target, getURL: () => url, on: (_name: string, listener: () => void) => { finished = listener } })
      finished()
    }
    // The new tab page is Orivon's own, though it lives in this session.
    loadWhole('orivon-shell://renderer/newtab/index.html')
    expect(hold(from('chrome-extension://abc/background.html'))).toBeInstanceOf(Promise)
    loadWhole('https://a.example/')
    await waiting
    expect(hold(from('chrome-extension://abc/background.html'))).toBeUndefined()
  })
})
