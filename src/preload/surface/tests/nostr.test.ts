import { describe, expect, it } from 'vitest'
import { NIP04_WORDS } from '../../../wallet/compat/nip07.js'
import { installNostr } from '../nostr.js'
import type { NostrBridge, NostrReply } from '../nostr.js'

const SLOT = Symbol.for('orivon.internal-net')

type Fn = (...args: unknown[]) => Promise<unknown>
interface Provider {
  getPublicKey: Fn
  signEvent: Fn
  getRelays: Fn
  nip44: { encrypt: Fn, decrypt: Fn }
  nip04: { encrypt: Fn, decrypt: Fn }
  [key: string]: unknown
}

function pageWindow (options: { callerIsPage?: (exclude: unknown) => boolean, slot?: boolean } = {}): Record<string | symbol, unknown> {
  const target: Record<string | symbol, unknown> = {}
  if (options.slot !== false) target[SLOT] = Object.freeze({ callerIsPage: options.callerIsPage ?? (() => true) })
  return target
}

const ok = (result: unknown): NostrReply => ({ ok: true, result })
function bridgeOf (reply: NostrReply | (() => Promise<NostrReply>)): NostrBridge & { calls: Array<[string, unknown]> } {
  const calls: Array<[string, unknown]> = []
  return { calls, request: async (method, params) => { calls.push([method, params]); return typeof reply === 'function' ? await reply() : reply } }
}
const providerOf = (target: object): Provider => (target as { nostr: Provider }).nostr

describe('installNostr', () => {
  it('defines window.nostr writable, configurable and enumerable, with the NIP-07 members and a nip44 pair', () => {
    const target = pageWindow()
    installNostr(bridgeOf(ok(null)), target)

    expect(Object.getOwnPropertyDescriptor(target, 'nostr')).toMatchObject({ writable: true, configurable: true, enumerable: true })
    const provider = providerOf(target)
    for (const name of ['getPublicKey', 'signEvent', 'getRelays']) expect(typeof provider[name], name).toBe('function')
    expect(typeof provider.nip44.encrypt).toBe('function')
    expect(typeof provider.nip44.decrypt).toBe('function')
    expect(Object.isExtensible(provider)).toBe(true)
  })

  it('lets another wallet replace window.nostr, as it can in any browser', () => {
    const target = pageWindow()
    installNostr(bridgeOf(ok(null)), target)
    expect(() => { target['nostr'] = { getPublicKey: async () => 'someone else' } }).not.toThrow()
  })
})

describe('what the page calls', () => {
  it('sends getPublicKey and getRelays with no parameters and resolves the result', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok('7e'.repeat(32)))
    installNostr(bridge, target)

    await expect(providerOf(target).getPublicKey()).resolves.toBe('7e'.repeat(32))
    await expect(providerOf(target).getRelays()).resolves.toBe('7e'.repeat(32))
    expect(bridge.calls).toEqual([['getPublicKey', undefined], ['getRelays', undefined]])
  })

  it('sends signEvent with the event as its one argument, and NIP-44 with the key and the text', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok('answer'))
    installNostr(bridge, target)
    const event = { created_at: 1, kind: 1, tags: [], content: 'x' }

    await providerOf(target).signEvent(event)
    await providerOf(target).nip44.encrypt('aa', 'plain')
    await providerOf(target).nip44.decrypt('bb', 'sealed')

    expect(bridge.calls).toEqual([['signEvent', [event]], ['nip44.encrypt', ['aa', 'plain']], ['nip44.decrypt', ['bb', 'sealed']]])
  })

  it('works detached from window.nostr, as a client that destructures it calls it', async () => {
    const target = pageWindow()
    installNostr(bridgeOf(ok('k')), target)
    const { getPublicKey } = providerOf(target)
    await expect(getPublicKey()).resolves.toBe('k')
  })

  it('rejects with the code and words the main process answered', async () => {
    const target = pageWindow()
    installNostr(bridgeOf({ ok: false, code: 'denied', message: 'User rejected the request.' }), target)
    await expect(providerOf(target).getPublicKey()).rejects.toMatchObject({ code: 'denied', message: 'User rejected the request.' })
  })

  it('rejects with internal when the bridge fails or answers something that is not a reply', async () => {
    const failing = pageWindow()
    installNostr(bridgeOf(async () => { throw new Error('ipc') }), failing)
    await expect(providerOf(failing).getPublicKey()).rejects.toMatchObject({ code: 'internal', message: 'Internal error' })

    const odd = pageWindow()
    installNostr(bridgeOf(() => Promise.resolve(undefined as unknown as NostrReply)), odd)
    await expect(providerOf(odd).signEvent({})).rejects.toMatchObject({ code: 'internal' })

    const sync = pageWindow()
    installNostr({ request: () => { throw new Error('not cloneable') } }, sync)
    await expect(providerOf(sync).signEvent({})).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('NIP-04', () => {
  it('is named and refused on the page, with the words main uses, and never sent as NIP-44', async () => {
    const target = pageWindow()
    const bridge = bridgeOf(ok('plain'))
    installNostr(bridge, target)

    await expect(providerOf(target).nip04.encrypt('aa', 'text')).rejects.toMatchObject({ code: 'unavailable', message: NIP04_WORDS })
    await expect(providerOf(target).nip04.decrypt('aa', 'sealed')).rejects.toMatchObject({ code: 'unavailable', message: NIP04_WORDS })
    expect(bridge.calls).toEqual([])
  })
})

describe('who may call', () => {
  const everything = async (provider: Provider): Promise<void> => {
    await provider.getPublicKey()
    await provider.getRelays()
    await provider.signEvent({})
    await provider.nip44.encrypt('aa', 'x')
    await provider.nip44.decrypt('aa', 'x')
  }

  it('refuses every method, with denied and nothing sent, when the page-caller check says the caller is not the page', async () => {
    const target = pageWindow({ callerIsPage: () => false })
    const bridge = bridgeOf(ok('k'))
    installNostr(bridge, target)
    const provider = providerOf(target)

    for (const run of [provider.getPublicKey, provider.getRelays, provider.signEvent, provider.nip44.encrypt, provider.nip44.decrypt]) {
      await expect(run(), String(run.name)).rejects.toMatchObject({ code: 'denied' })
    }
    expect(bridge.calls).toEqual([])
  })

  it('refuses every method when the window has no internal-net slot, or its check throws', async () => {
    const none = pageWindow({ slot: false })
    const bridge = bridgeOf(ok('k'))
    installNostr(bridge, none)
    await expect(everything(providerOf(none))).rejects.toMatchObject({ code: 'denied' })

    const throwing = pageWindow({ callerIsPage: () => { throw new Error('tampered') } })
    installNostr(bridge, throwing)
    await expect(providerOf(throwing).signEvent({})).rejects.toMatchObject({ code: 'denied' })
    expect(bridge.calls).toEqual([])
  })

  it('reads the page-caller check once, at install, so a later plant under the registered symbol grants nothing', async () => {
    const target = pageWindow({ callerIsPage: () => false })
    const bridge = bridgeOf(ok('k'))
    installNostr(bridge, target)
    Reflect.defineProperty(target, SLOT, { value: { callerIsPage: () => true }, configurable: true })

    await expect(providerOf(target).getPublicKey()).rejects.toMatchObject({ code: 'denied' })
    expect(bridge.calls).toEqual([])
  })

  it('hands the page-caller check the method itself, so the stack is read from the page that called it', async () => {
    const seen: unknown[] = []
    const target = pageWindow({ callerIsPage: (exclude) => { seen.push(exclude); return true } })
    installNostr(bridgeOf(ok('k')), target)
    const provider = providerOf(target)

    await provider.getPublicKey()
    await provider.signEvent({})
    await provider.nip44.encrypt('aa', 'x')

    expect(seen).toEqual([provider.getPublicKey, provider.signEvent, provider.nip44.encrypt])
  })
})
