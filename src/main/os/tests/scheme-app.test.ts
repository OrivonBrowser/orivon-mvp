import { describe, expect, it, vi } from 'vitest'
import { SETTLE_MS } from '../default-browser.js'
import type { DefaultBrowserHost, Launcher } from '../default-browser.js'
import { countSchemeApps, isOfferableScheme, makeSchemeApp, readSchemeApp } from '../scheme-app.js'

const everything = (): boolean => true
const nothing = (): boolean => false

/** A host whose system keeps a set of schemes registered: `setDefault` adds one unless the system declines. */
function host (over: { platform?: NodeJS.Platform, launcher?: Launcher, declines?: boolean, held?: string[], mayRegister?: (scheme: string) => Promise<boolean> } = {}): DefaultBrowserHost & { isDefault: ReturnType<typeof vi.fn>, setDefault: ReturnType<typeof vi.fn> } {
  const held = new Set(over.held ?? [])
  return {
    platform: over.platform ?? 'linux',
    launcher: over.launcher ?? 'installed',
    isDefault: vi.fn(async (scheme: string) => held.has(scheme)),
    setDefault: vi.fn((scheme: string) => { if (over.declines !== true) held.add(scheme); return over.declines !== true }),
    openSettings: vi.fn(async () => {}),
    ...(over.mayRegister === undefined ? {} : { mayRegister: over.mayRegister })
  }
}

const noWait = vi.fn(async () => {})

describe('which schemes the control may be offered for', () => {
  it('takes a lower-case scheme and refuses http, https and orivon, which other flows own', () => {
    for (const scheme of ['fixproto', 'a', 'x-y', 'a+b', 'a.b', 'a1']) expect(isOfferableScheme(scheme), scheme).toBe(true)
    for (const scheme of ['http', 'https', 'orivon']) expect(isOfferableScheme(scheme), scheme).toBe(false)
  })

  it('refuses anything that is not a scheme, so nothing a page sends reaches the system\'s tools', () => {
    for (const scheme of ['', '1abc', '-a', 'A', 'Fix', 'a b', 'a/b', 'a:', 'a://', '--help', 'a;b', 'a\nb', 'a'.repeat(32), 'ünï', undefined, null, 7, {}]) expect(isOfferableScheme(scheme), String(scheme)).toBe(false)
  })
})

describe('reading the computer\'s app for a scheme', () => {
  it('asks the system nothing for a scheme no integration serves, one the browser keeps, or a run that may not register', async () => {
    const asked = host()
    expect(await readSchemeApp(asked, 'fixproto', nothing)).toEqual({ state: 'unavailable', reason: 'not-served' })
    for (const scheme of ['http', 'https', 'orivon']) expect(await readSchemeApp(asked, scheme, everything)).toEqual({ state: 'unavailable', reason: 'not-offered' })
    expect(await readSchemeApp(host({ launcher: 'source' }), 'fixproto', everything)).toEqual({ state: 'unavailable', reason: 'source' })
    expect(await readSchemeApp(host({ launcher: 'appimage' }), 'fixproto', everything)).toEqual({ state: 'unavailable', reason: 'appimage' })
    expect(await readSchemeApp(host({ platform: 'freebsd' }), 'fixproto', everything)).toEqual({ state: 'unavailable', reason: 'platform' })
    expect(asked.isDefault).not.toHaveBeenCalled()
  })

  it('says whether the system already opens the scheme with Orivon', async () => {
    expect(await readSchemeApp(host(), 'fixproto', everything)).toEqual({ state: 'can-set' })
    expect(await readSchemeApp(host({ held: ['fixproto'] }), 'fixproto', everything)).toEqual({ state: 'default' })
  })

  it('reads a system that cannot answer as unread, never as a button that may do nothing', async () => {
    const broken = host()
    broken.isDefault.mockRejectedValue(new Error('no tool'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await readSchemeApp(broken, 'fixproto', everything)).toEqual({ state: 'unavailable', reason: 'unread' })
  })
})

describe('a scheme the system keeps for its own classes', () => {
  it('is never offered, and never registered, when the system says registering it would write over another class', async () => {
    const system = host({ platform: 'win32', mayRegister: async () => false })
    expect(await readSchemeApp(system, 'fixproto', everything)).toEqual({ state: 'unavailable', reason: 'kept' })
    expect(await makeSchemeApp(system, 'fixproto', everything, noWait)).toEqual({ state: 'unavailable', reason: 'kept', ok: false })
    expect(system.setDefault).not.toHaveBeenCalled()
  })

  it('is offered when the system says it may be registered', async () => {
    const system = host({ platform: 'win32', mayRegister: async (scheme) => scheme === 'fixproto' })
    expect(await readSchemeApp(system, 'fixproto', everything)).toEqual({ state: 'can-set' })
    expect(await makeSchemeApp(system, 'fixproto', everything, noWait)).toEqual({ state: 'default', ok: true })
    expect(await makeSchemeApp(system, 'fixother', everything, noWait)).toEqual({ state: 'unavailable', reason: 'kept', ok: false })
    expect(system.setDefault.mock.calls).toEqual([['fixproto']])
  })

  it('reads a system that cannot say as unread, and registers nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const system = host({ platform: 'win32', mayRegister: async () => { throw new Error('no registry') } })
    expect(await makeSchemeApp(system, 'fixproto', everything, noWait)).toEqual({ state: 'unavailable', reason: 'unread', ok: false })
    expect(system.setDefault).not.toHaveBeenCalled()
  })

  it('refuses a name Windows gives a file type on every system, before any call to the system', async () => {
    for (const platform of ['linux', 'win32', 'darwin'] as const) {
      for (const scheme of ['exefile', 'folder', 'lnkfile', 'chromehtml', 'msedgehtm', 'htmlfile']) {
        const system = host({ platform })
        expect(await readSchemeApp(system, scheme, everything), `${platform} ${scheme}`).toEqual({ state: 'unavailable', reason: 'kept' })
        expect(await makeSchemeApp(system, scheme, everything, noWait), `${platform} ${scheme}`).toEqual({ state: 'unavailable', reason: 'kept', ok: false })
        expect(system.isDefault).not.toHaveBeenCalled()
        expect(system.setDefault).not.toHaveBeenCalled()
      }
    }
  })

  it('is not counted, and the system is not asked about it', async () => {
    const system = host({ held: ['exefile', 'fixproto'] })
    expect(await countSchemeApps(system, ['exefile', 'fixproto'])).toBe(1)
    expect(system.isDefault.mock.calls).toEqual([['fixproto']])
  })
})

describe('making Orivon the computer\'s app for a scheme', () => {
  it('registers the scheme once, waits, and reads the system back', async () => {
    const system = host()
    const result = await makeSchemeApp(system, 'fixproto', everything, noWait)
    expect(result).toEqual({ state: 'default', ok: true })
    expect(system.setDefault.mock.calls).toEqual([['fixproto']])
    expect(noWait).toHaveBeenCalledWith(SETTLE_MS)
  })

  it('says so when the system did not take it, and leaves the scheme as it was', async () => {
    const system = host({ declines: true })
    expect(await makeSchemeApp(system, 'fixproto', everything, noWait)).toEqual({ state: 'can-set', ok: false })
    expect(system.setDefault).toHaveBeenCalledTimes(1)
  })

  it('does not register again a scheme that is already Orivon\'s', async () => {
    const system = host({ held: ['fixproto'] })
    expect(await makeSchemeApp(system, 'fixproto', everything, noWait)).toEqual({ state: 'default', ok: true })
    expect(system.setDefault).not.toHaveBeenCalled()
  })

  it('registers nothing for a scheme no integration serves, one the browser keeps, or a run that may not register', async () => {
    for (const [system, scheme, served] of [[host(), 'fixproto', nothing], [host(), 'https', everything], [host(), 'orivon', everything], [host({ launcher: 'source' }), 'fixproto', everything], [host({ launcher: 'appimage' }), 'fixproto', everything]] as const) {
      const result = await makeSchemeApp(system, scheme, served, noWait)
      expect(result.ok).toBe(false)
      expect(system.setDefault, scheme).not.toHaveBeenCalled()
    }
  })

  it('survives a registration that throws, and reads the system back', async () => {
    const system = host()
    system.setDefault.mockRejectedValue(new Error('the tool failed'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await makeSchemeApp(system, 'fixproto', everything, noWait)).toEqual({ state: 'can-set', ok: false })
  })

  it('never names the scheme in a log line', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const system = host()
    system.setDefault.mockRejectedValue(new Error('the tool failed'))
    await makeSchemeApp(system, 'fixproto', everything, noWait)
    expect(log.mock.calls.flat().join(' ')).not.toContain('fixproto')
  })
})

describe('counting the schemes the computer opens with Orivon', () => {
  it('counts the served schemes the system says are Orivon\'s, and not which', async () => {
    expect(await countSchemeApps(host({ held: ['a', 'c'] }), ['a', 'b', 'c', 'a'])).toBe(2)
  })

  it('counts none where a run may not register, without asking, and none for a scheme the browser keeps', async () => {
    const source = host({ launcher: 'source', held: ['a'] })
    expect(await countSchemeApps(source, ['a'])).toBe(0)
    expect(source.isDefault).not.toHaveBeenCalled()
    expect(await countSchemeApps(host({ held: ['https', 'orivon'] }), ['https', 'orivon'])).toBe(0)
  })

  it('reads a system that cannot say as none', async () => {
    const broken = host()
    broken.isDefault.mockRejectedValue(new Error('no tool'))
    expect(await countSchemeApps(broken, ['a', 'b'])).toBe(0)
  })

  it('asks for many schemes in batches, never all at once', async () => {
    let open = 0
    let most = 0
    const system = host()
    system.isDefault.mockImplementation(async () => { open += 1; most = Math.max(most, open); await Promise.resolve(); open -= 1; return false })
    await countSchemeApps(system, Array.from({ length: 30 }, (_, index) => `s${String(index)}`))
    expect(most).toBeLessThanOrEqual(8)
    expect(system.isDefault).toHaveBeenCalledTimes(30)
  })
})
