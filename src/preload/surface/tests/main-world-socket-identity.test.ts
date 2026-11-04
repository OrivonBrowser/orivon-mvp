import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { LIMITS, fakeBridge, fakeSocketBridgeResult, installWithStreams } from './main-world-socket.test-helpers.js'

// orivon.id.requestIdentity (main-world-socket.ts): the alias of NOSTR_0_1 it is, built over the same two round trips as orivon.use, so its
// grant is the one window.nostr has. The handle it hands back, what it refuses before asking anything, and how it learns a grant went.

type Fn = (...args: unknown[]) => Promise<unknown>
interface Identity { id: string, kind: string, closed: Promise<void>, close: Fn, publicKey: Fn, signEvent: Fn, [key: string]: unknown }
type RequestIdentity = (opts?: unknown) => Promise<Identity | null>

const frameNamed = (filename: string): <T>(fn: () => T) => T => new vm.Script('(fn) => fn()', { filename }).runInThisContext() as <T>(fn: () => T) => T
const asPageFrame = frameNamed('https://orivon-test.example/app.js')
const asExtensionFrame = frameNamed('chrome-extension://abcdefghijklmnopabcdefghijklmnop/content.js')

const KEY = '7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e'
const BOTH = [{ code: 'NOSTR_0_1', functions: ['getPublicKey', 'signEvent'] }]
const denied = (): Error => Object.assign(new Error('this code is not granted to this caller'), { name: 'OrivonError', code: 'denied' })

function install (
  useRequest: (codes: readonly string[], groups?: readonly string[]) => Promise<unknown> = async () => BOTH,
  useCall: (code: string, fn: string, args: readonly unknown[]) => Promise<unknown> = async (_code, fn) => fn === 'getPublicKey' ? { hex: KEY, npub: 'npub1x' } : undefined,
  attributeCallers = true
): { requestIdentity: RequestIdentity, request: ReturnType<typeof vi.fn>, called: ReturnType<typeof vi.fn> } {
  const request = vi.fn(useRequest)
  const called = vi.fn(useCall)
  const target: Record<string, unknown> = {}
  installWithStreams({ ...fakeBridge(fakeSocketBridgeResult()), useRequest: request as never, useCall: called as never }, LIMITS, target, attributeCallers)
  return { requestIdentity: (target.orivon as { id: { requestIdentity: RequestIdentity } }).id.requestIdentity, request, called }
}

const ask = async (requestIdentity: RequestIdentity, opts: unknown = { kind: 'nostr' }): Promise<Identity | null> => await asPageFrame(async () => await requestIdentity(opts))
const onPage = async <T>(run: () => Promise<T>): Promise<T> => await asPageFrame(run)
const failureOf = async (run: () => Promise<unknown>): Promise<unknown> => await onPage(run).then(() => undefined, (error: unknown) => error)

describe('requestIdentity -- what it asks, and of whom', () => {
  it('asks for NOSTR_0_1 under its public-key and sign groups in one question, as orivon.use would', async () => {
    const { requestIdentity, request } = install()

    const identity = await ask(requestIdentity)

    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(['NOSTR_0_1'], ['public-key', 'sign'])
    expect(identity?.kind).toBe('nostr')
  })

  it.each(['Nostr', 'NOSTR', 'nostr ', 'constructor', 'toString', '__proto__', 'hasOwnProperty', '', 'nostr\0'])('answers null for the kind %j without asking anything', async (kind) => {
    const { requestIdentity, request } = install()

    expect(await ask(requestIdentity, { kind })).toBeNull()
    expect(request).not.toHaveBeenCalled()
  })

  it.each([undefined, null, 'nostr', 7, [], {}, { kind: 7 }, { kind: ['nostr'] }, { kind: { toString: () => 'nostr' } }, { get kind () { return 'nostr' } }])('answers null for options %j without asking anything', async (opts) => {
    const { requestIdentity, request } = install()

    expect(await onPage(async () => await requestIdentity(opts))).toBeNull()
    expect(request).not.toHaveBeenCalled()
  })

  it('answers null when nothing was granted, or the entry is not exactly what was asked, or no function survives', async () => {
    for (const entry of [null, undefined, { code: 'ETH_0_1', functions: ['getPublicKey'] }, { functions: ['getPublicKey'] }, { code: 'NOSTR_0_1', functions: 'getPublicKey' }, { code: 'NOSTR_0_1', functions: [] }, { code: 'NOSTR_0_1', functions: ['nip44Encrypt'] }, 'NOSTR_0_1', { code: 'NOSTR_0_1', get functions () { return ['getPublicKey'] } }]) {
      const { requestIdentity } = install(async () => [entry])
      expect(await ask(requestIdentity), JSON.stringify(entry)).toBeNull()
    }
  })

  it('lets a fresh decline reject denied, as orivon.use does', async () => {
    const { requestIdentity } = install(async () => { throw denied() })

    expect(await failureOf(async () => await requestIdentity({ kind: 'nostr' }))).toMatchObject({ code: 'denied' })
  })

  it('shows no new question for a second request after the first handle was closed: close() asks nothing and withdraws nothing', async () => {
    const { requestIdentity, request, called } = install()
    const first = await ask(requestIdentity)

    await onPage(async () => await first?.close())
    const second = await ask(requestIdentity)

    expect(second).not.toBeNull()
    expect(second).not.toBe(first)
    expect(request).toHaveBeenCalledTimes(2)
    expect(called).not.toHaveBeenCalled()
    expect(request.mock.calls[1]).toEqual(request.mock.calls[0])
  })
})

describe('requestIdentity -- the handle', () => {
  it('is frozen, has no prototype and is not thenable, so awaiting it hands back the handle itself', async () => {
    const { requestIdentity } = install()

    const identity = await ask(requestIdentity) as Identity

    expect(Object.isFrozen(identity)).toBe(true)
    expect(Object.getPrototypeOf(identity)).toBeNull()
    expect('then' in identity).toBe(false)
    expect(Object.keys(identity).sort()).toEqual(['close', 'closed', 'id', 'kind', 'publicKey', 'signEvent'])
    expect(typeof identity.id).toBe('string')
    await expect(Promise.resolve(identity)).resolves.toBe(identity)
  })

  it('gives each handle an id of its own', async () => {
    const { requestIdentity } = install()
    const first = await ask(requestIdentity) as Identity
    const second = await ask(requestIdentity) as Identity
    expect(first.id).not.toBe(second.id)
  })

  it('answers publicKey as the bytes of the key NOSTR_0_1.getPublicKey gives the origin', async () => {
    const { requestIdentity, called } = install()
    const identity = await ask(requestIdentity) as Identity

    const key = await onPage(async () => await identity.publicKey()) as Uint8Array

    expect(key).toBeInstanceOf(Uint8Array)
    expect(Buffer.from(key).toString('hex')).toBe(KEY)
    expect(called).toHaveBeenCalledWith('NOSTR_0_1', 'getPublicKey', [])
  })

  it('refuses an answer that is not a 64-character lower-case key', async () => {
    for (const answer of [null, 'x', {}, { hex: KEY.toUpperCase() }, { hex: KEY.slice(2) }, { hex: 7 }]) {
      const { requestIdentity } = install(undefined, async () => answer)
      const identity = await ask(requestIdentity) as Identity
      expect(await failureOf(async () => await identity.publicKey()), JSON.stringify(answer)).toMatchObject({ code: 'unavailable' })
    }
  })

  it('signs through NOSTR_0_1.signEvent with the event in the module\'s spelling, and answers the event in NIP-01\'s', async () => {
    const signed = { id: 'a'.repeat(64), pubkey: KEY, createdAt: 1_700_000_000, kind: 1, tags: [['t', 'x']], content: 'hello', sig: 'b'.repeat(128) }
    const { requestIdentity, called } = install(undefined, async () => signed)
    const identity = await ask(requestIdentity) as Identity
    const tags = [['t', 'x']]

    const answer = await onPage(async () => await identity.signEvent({ created_at: 1_700_000_000, kind: 1, tags, content: 'hello' }))

    expect(called).toHaveBeenCalledWith('NOSTR_0_1', 'signEvent', [{ createdAt: 1_700_000_000, kind: 1, tags: [['t', 'x']], content: 'hello' }])
    expect(answer).toEqual({ id: signed.id, pubkey: KEY, created_at: 1_700_000_000, kind: 1, tags: [['t', 'x']], content: 'hello', sig: signed.sig })
  })

  it('refuses an event with a field NIP-01 does not sign, such as a pubkey, and one that is not an object, before anything is called', async () => {
    const { requestIdentity, called } = install()
    const identity = await ask(requestIdentity) as Identity
    const event = { created_at: 1, kind: 1, tags: [], content: 'x' }

    for (const value of [{ ...event, pubkey: KEY }, { ...event, id: 'a' }, { ...event, extra: 1 }, null, 'text', 7, [event]]) {
      expect(await failureOf(async () => await identity.signEvent(value)), JSON.stringify(value)).toMatchObject({ code: 'invalid' })
    }
    expect(called).not.toHaveBeenCalled()
  })

  it('passes a Reject of the sheet through as denied, and stays usable', async () => {
    let rejected = true
    const { requestIdentity, called } = install(undefined, async (_code, fn) => {
      if (fn === 'getPublicKey') return { hex: KEY, npub: 'npub1x' }
      if (rejected) throw denied()
      return { id: 'a'.repeat(64), pubkey: KEY, createdAt: 1, kind: 1, tags: [], content: 'x', sig: 'b'.repeat(128) }
    })
    const identity = await ask(requestIdentity) as Identity
    const event = { created_at: 1, kind: 1, tags: [], content: 'x' }

    expect(await failureOf(async () => await identity.signEvent(event))).toMatchObject({ code: 'denied' })
    rejected = false
    expect(await onPage(async () => await identity.signEvent(event))).toMatchObject({ kind: 1 })
    expect(called.mock.calls.map((call) => call[1])).toEqual(['signEvent', 'getPublicKey', 'signEvent'])
    await expect(Promise.race([identity.closed.then(() => 'closed'), Promise.resolve('open')])).resolves.toBe('open')
  })
})

describe('requestIdentity -- what a handle is given, and what it learns', () => {
  it('refuses a function the handle was never given as denied, without calling', async () => {
    const { requestIdentity, called } = install(async () => [{ code: 'NOSTR_0_1', functions: ['getPublicKey'] }])
    const identity = await ask(requestIdentity) as Identity

    expect(await failureOf(async () => await identity.signEvent({ created_at: 1, kind: 1, tags: [], content: 'x' }))).toMatchObject({ code: 'denied' })
    expect(called).not.toHaveBeenCalled()
    expect(await onPage(async () => await identity.publicKey())).toBeInstanceOf(Uint8Array)
    expect(await failureOf(async () => await identity.signEvent({ created_at: 1, kind: 1, tags: [], content: 'x' }))).toMatchObject({ code: 'denied' })
  })

  it('resolves closed when close() is called, refuses later calls as closed, and closes again without error', async () => {
    const { requestIdentity, called } = install()
    const identity = await ask(requestIdentity) as Identity

    await onPage(async () => await identity.close())
    await onPage(async () => await identity.close())

    await expect(identity.closed).resolves.toBeUndefined()
    expect(await failureOf(async () => await identity.publicKey())).toMatchObject({ code: 'closed' })
    expect(await failureOf(async () => await identity.signEvent({ created_at: 1, kind: 1, tags: [], content: 'x' }))).toMatchObject({ code: 'closed' })
    expect(called).not.toHaveBeenCalled()
  })

  it('learns that the site was switched off at its next call: the call rejects revoked, closed rejects revoked, and so does every call after', async () => {
    const { requestIdentity, called } = install(undefined, async () => { throw denied() })
    const identity = await ask(requestIdentity) as Identity
    const settled = identity.closed.then(() => 'resolved', (error: unknown) => error)

    expect(await failureOf(async () => await identity.publicKey())).toMatchObject({ name: 'OrivonError', code: 'revoked' })
    expect(await settled).toMatchObject({ name: 'OrivonError', code: 'revoked' })
    const callsBefore = called.mock.calls.length
    expect(await failureOf(async () => await identity.signEvent({ created_at: 1, kind: 1, tags: [], content: 'x' }))).toMatchObject({ code: 'revoked' })
    expect(called.mock.calls.length).toBe(callsBefore)
  })

  it('does not reject closed with nothing awaiting it: an unhandled rejection would end a page that never listens', async () => {
    const unhandled: unknown[] = []
    const listener = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', listener)
    try {
      const { requestIdentity } = install(undefined, async () => { throw denied() })
      const identity = await ask(requestIdentity) as Identity
      await failureOf(async () => await identity.publicKey())
      await new Promise((resolve) => setTimeout(resolve, 20))
    } finally {
      process.off('unhandledRejection', listener)
    }
    expect(unhandled).toEqual([])
  })

  it('tells a Reject of a signature from a site switched off by asking for the key again, and turns the denial into revoked only when that is denied too', async () => {
    const offAt = { signAndKey: false }
    const { requestIdentity } = install(undefined, async (_code, fn) => {
      if (offAt.signAndKey) throw denied()
      if (fn === 'getPublicKey') return { hex: KEY, npub: 'npub1x' }
      throw denied()
    })
    const identity = await ask(requestIdentity) as Identity
    const event = { created_at: 1, kind: 1, tags: [], content: 'x' }

    expect(await failureOf(async () => await identity.signEvent(event))).toMatchObject({ code: 'denied' })
    offAt.signAndKey = true
    expect(await failureOf(async () => await identity.signEvent(event))).toMatchObject({ code: 'revoked' })
    await expect(identity.closed).rejects.toMatchObject({ code: 'revoked' })
  })
})

describe('requestIdentity -- who may call', () => {
  it('refuses a caller that is an extension\'s script, for the request and for every method of a handle it holds', async () => {
    const { requestIdentity, request } = install()

    expect(await asExtensionFrame(async () => await requestIdentity({ kind: 'nostr' }).then(() => 'answered', (error: unknown) => error))).toMatchObject({ code: 'denied' })
    expect(request).not.toHaveBeenCalled()

    const identity = await ask(requestIdentity) as Identity
    for (const run of [identity.publicKey, identity.signEvent, identity.close]) {
      expect(await asExtensionFrame(async () => await run({ created_at: 1, kind: 1, tags: [], content: 'x' }).then(() => 'answered', (error: unknown) => error)), String(run.name)).toMatchObject({ code: 'denied' })
    }
  })

  it('is not wrapped where no page frame can be attributed, the child host\'s install, so its own script may call', async () => {
    const { requestIdentity } = install(undefined, undefined, false)
    expect(await requestIdentity({ kind: 'nostr' })).not.toBeNull()
  })
})
