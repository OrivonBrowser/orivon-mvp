// A use.request, use.call or use.stream that fails leaves one line in main's log: who asked (`site`, or the name of one of Orivon's own callers),
// the method, what was asked and how it failed, so a report of a call that fails can say which one. The line never carries an argument, a result or
// the address of a site, a call that only the page withdrew is not written, and what the page receives is the error itself.

import { format } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { streamModuleJson } from '../../../standards/tests/module-fixture.js'
import { fail } from '../../errors.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import type { CodeGrantAnswer, UseCtx, UseRouter } from '../../use-contracts.js'
import { dispatchUse } from '../dispatch/use.js'
import type { UseControlMethod } from '../dispatch/use.js'
import { APP, frameFor, stubBroker } from './ipc.test-helpers.js'

const NET = 'BTC_NET_0_1'
/** What the page passes as an argument: it must never reach the log. */
const SECRET_ARG = 'sentinel-label-5ec2e7'
const lookup = { code: NET, fn: 'lookup', args: [SECRET_ARG] }
const refusal = 'no provider can answer this call now'
const answer: CodeGrantAnswer = { decision: 'remembered', groups: [{ code: NET, groups: ['read'] }] }

let log: MockInstance<typeof console.error>
beforeEach(() => { log = vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

/** Each console.error call as the log prints it, so an object passed beside the message shows in the line. */
const lines = (): string[] => log.mock.calls.map((args) => format(...args))

/** A module with a function that streams and one that takes text, which is what a page's argument is here. */
function lookupModule (): StandardModule {
  const module = streamModuleJson()
  module.functions.lookup = { group: 'read', args: [{ name: 'label', type: { kind: 'string', maxLength: 64 } }], result: { kind: 'string', maxLength: 64 }, deadlineMs: 10_000, effect: 'network' }
  return module as StandardModule
}

function world (router: UseRouter, options: { granted?: boolean, ask?: UseCtx['askCodeGrant'], origin?: string } = {}) {
  const real = createUseCapability({
    ledger: new CodeGrantLedger({ now: Date.now }),
    standards: createStandardRegistry([lookupModule()]),
    now: Date.now,
    canonical: (origin) => origin
  })
  const asker = options.origin ?? APP
  if (options.granted !== false) real.grant(asker, real.plan(asker, [NET]), answer)
  const ctx: UseCtx = { standards: { useRouter: router }, ...(options.ask === undefined ? {} : { askCodeGrant: options.ask }) }
  return { ctx, broker: stubBroker([], { use: real }) }
}

/** What the page receives: the error `dispatchUse` threw, or the answer it returned. */
async function outcome (w: ReturnType<typeof world>, method: UseControlMethod, payload: unknown, ends: { abandoned?: AbortSignal, cancelled?: AbortSignal, origin?: string } = {}): Promise<unknown> {
  const signal = ends.abandoned ?? new AbortController().signal
  const asker = ends.origin ?? APP
  try {
    return await dispatchUse(w.broker, asker, method, 'req-1', payload, w.ctx, frameFor(asker), undefined, signal, ends.cancelled)
  } catch (error) {
    return error
  }
}

const refusing: UseRouter = { hasProvider: () => true, call: async () => { throw fail('unavailable', refusal) } }
/** A router whose call waits for its signal, then fails as a withdrawn call does. */
const waiting: UseRouter = {
  hasProvider: () => true,
  call: async (_call, stop) => await new Promise((_resolve, reject) => { stop.addEventListener('abort', () => { reject(fail('closed', 'the call was withdrawn')) }) })
}

describe('a failed use.call', () => {
  it('writes one line with who asked, the code and function, the error code and its message, and throws the error itself', async () => {
    const failure = fail('unavailable', refusal)
    const w = world({ hasProvider: () => true, call: async () => { throw failure } })

    expect(await outcome(w, 'use.call', lookup)).toBe(failure)
    expect(lines()).toEqual([`[use] site use.call ${NET}.lookup failed: unavailable: ${refusal}`])
  })

  it('never writes an argument the page passed', async () => {
    const w = world(refusing)
    await outcome(w, 'use.call', lookup)
    expect(lines().join('\n')).not.toContain(SECRET_ARG)
  })

  it('names an error the broker did not make as internal', async () => {
    const w = world({ hasProvider: () => true, call: async () => { throw new Error('socket hang up') } })
    await outcome(w, 'use.call', lookup)
    expect(lines()).toEqual([`[use] site use.call ${NET}.lookup failed: internal: socket hang up`])
  })

  it('cuts a long message to one line of about 300 characters', async () => {
    const w = world({ hasProvider: () => true, call: async () => { throw fail('unavailable', `first\nsecond ${'x'.repeat(1_000)}`) } })
    await outcome(w, 'use.call', lookup)

    const [line = ''] = lines()
    expect(lines()).toHaveLength(1)
    expect(line).not.toContain('\n')
    expect(line).toContain('first second xxx')
    expect(line.length).toBeLessThan(400)
  })

  it('writes nothing for a call that answers', async () => {
    const w = world({ hasProvider: () => true, call: async () => 'found' })
    expect(await outcome(w, 'use.call', lookup)).toBe('found')
    expect(lines()).toEqual([])
  })

  it('writes nothing for a call that fails after the page ran out of its budget', async () => {
    const abandoned = new AbortController()
    const w = world(waiting)
    const pending = outcome(w, 'use.call', lookup, { abandoned: abandoned.signal })
    abandoned.abort()

    expect(await pending).toMatchObject({ code: 'closed' })
    expect(lines()).toEqual([])
  })

  it('writes nothing for a call the page cancelled', async () => {
    const cancelled = new AbortController()
    const w = world(waiting)
    const pending = outcome(w, 'use.call', lookup, { cancelled: cancelled.signal })
    cancelled.abort()

    expect(await pending).toMatchObject({ code: 'closed' })
    expect(lines()).toEqual([])
  })
})

describe('a failed call names no site', () => {
  /** A site of the internet, a site on this computer, which the report's address pass keeps whole, and a document opened from this computer. */
  const sites = ['https://example.org', 'http://127.0.0.1:41234', 'file:///home/person/notes/page.html']

  it.each(sites)('says site, and holds no part of the address, for a call from %s', async (origin) => {
    const w = world(refusing, { origin })
    await outcome(w, 'use.call', lookup, { origin })

    expect(lines()).toEqual([`[use] site use.call ${NET}.lookup failed: unavailable: ${refusal}`])
    const parts = origin.replace(/^[a-z]+:\/\//, '').split(/[/:]/).filter((part) => part !== '')
    for (const part of parts) expect(lines().join('\n')).not.toContain(part)
  })

  it.each(['use.call', 'use.stream', 'use.request'] as const)('says site for a failed %s', async (method) => {
    const origin = 'http://127.0.0.1:41234'
    const w = world(refusing, { origin, granted: false })
    const payload = method === 'use.request' ? { codes: [NET] } : { code: NET, fn: 'lookup', args: [] }
    await outcome(w, method, payload, { origin })

    expect(lines()).toHaveLength(1)
    expect(lines().join('\n')).toMatch(/^\[use\] site use\./)
    expect(lines().join('\n')).not.toContain('127.0.0.1')
  })

  it.each([
    ['chrome-extension://abcdefghijklmnopabcdefghijklmnop', 'extension'],
    ['integration:https://resolver.example#names', 'integration']
  ])('says only the kind of %s', async (origin, kind) => {
    const w = world(refusing, { origin })
    await outcome(w, 'use.call', lookup, { origin })

    expect(lines()).toHaveLength(1)
    expect(lines().join('\n')).toMatch(new RegExp(`^\\[use\\] ${kind} use\\.call `))
    for (const part of ['abcdefghijklmnop', 'resolver', 'example', 'names']) expect(lines().join('\n')).not.toContain(part)
  })

  it('names one of Orivon\'s own callers', async () => {
    const origin = 'internal:browser'
    const w = world(refusing, { origin, granted: false })
    const refused = await outcome(w, 'use.call', lookup, { origin }) as Error

    expect(lines()).toEqual([`[use] ${origin} use.call ${NET}.lookup failed: denied: ${refused.message}`])
  })

  it('writes nothing for a site\'s call that the page withdrew', async () => {
    const origin = 'http://127.0.0.1:41234'
    const cancelled = new AbortController()
    const w = world(waiting, { origin })
    const pending = outcome(w, 'use.call', lookup, { origin, cancelled: cancelled.signal })
    cancelled.abort()

    expect(await pending).toMatchObject({ code: 'closed' })
    expect(lines()).toEqual([])
  })
})

describe('a failed use.stream', () => {
  it('writes one line naming the code and function, and throws the error itself', async () => {
    const failure = fail('unavailable', refusal)
    const w = world({ hasProvider: () => true, call: async () => 1, stream: async () => { throw failure } })

    expect(await outcome(w, 'use.stream', { code: NET, fn: 'watchBlocks', args: [1] })).toBe(failure)
    expect(lines()).toEqual([`[use] site use.stream ${NET}.watchBlocks failed: unavailable: ${refusal}`])
  })

  it('writes nothing for a stream that opens', async () => {
    const stream = { next: async () => ({ done: true, value: undefined }), cancel: () => {} }
    const w = world({ hasProvider: () => true, call: async () => 1, stream: async () => stream })

    expect(await outcome(w, 'use.stream', { code: NET, fn: 'watchBlocks', args: [1] })).toBeUndefined()
    expect(lines()).toEqual([])
  })
})

describe('a failed use.request', () => {
  it('writes one line naming every code asked, and throws the error itself', async () => {
    const w = world(refusing, { granted: false })

    expect(await outcome(w, 'use.request', { codes: [NET, 'XMR_0_1'] })).toMatchObject({ code: 'unavailable' })
    expect(lines()).toEqual([`[use] site use.request ${NET},XMR_0_1 failed: unavailable: this browser cannot ask for a standard right now`])
  })

  it('writes nothing for a request that is answered', async () => {
    const w = world(refusing, { ask: async () => answer })
    expect(await outcome(w, 'use.request', { codes: [NET] })).toMatchObject([{ code: NET }])
    expect(lines()).toEqual([])
  })

  it('writes nothing for a question the page left unanswered by running out of its budget', async () => {
    const abandoned = new AbortController()
    const ask: UseCtx['askCodeGrant'] = async (_origin, _plan, _caller, stop) => await new Promise((_resolve, reject) => { stop.addEventListener('abort', () => { reject(new Error('the page left')) }) })
    const w = world(refusing, { granted: false, ask })
    const pending = outcome(w, 'use.request', { codes: [NET] }, { abandoned: abandoned.signal })
    abandoned.abort()

    expect(await pending).toMatchObject({ code: 'unavailable' })
    expect(lines()).toEqual([])
  })
})

describe('a use call that is refused before it is routed', () => {
  it('is written as the broker refused it', async () => {
    const w = world(refusing, { granted: false })
    const refused = await outcome(w, 'use.call', { code: NET, fn: 'getBlockHeight', args: [] }) as Error

    expect(refused).toMatchObject({ code: 'denied' })
    expect(lines()).toEqual([`[use] site use.call ${NET}.getBlockHeight failed: denied: ${refused.message}`])
  })
})
