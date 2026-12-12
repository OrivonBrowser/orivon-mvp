import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal, testPrincipal } from '../../../broker/policy/principal.js'
import { MAX_FAILURE_DETAIL } from '../../../integrations/host-protocol.js'
import { unpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { MAX_TEXT_RECORD_LENGTH } from '../../../standards/record-reading.js'
import type { InboundCall } from '../channel.js'
import { HOST_CONSOLE_LINES_PER_MINUTE } from '../host-console.js'
import { ETH, NET, NODE, SITE, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

/** The integration of a folder the person loaded for testing: the one kind of integration whose own text a line carries. */
const FOLDER = integrationPrincipal(unpackedOrigin('names-site-0a1b2c3d'), 'node') ?? ''

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

function inbound (overrides: Partial<InboundCall> = {}): InboundCall {
  const deadlineAt = overrides.deadlineAt ?? Date.now() + 10_000
  return { code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt }, ...overrides }
}

/** Asks the document for a call, waits until it was sent, and returns its id and the promise of its end. */
async function ask (r: Rig, overrides: Partial<InboundCall> = {}): Promise<{ id: number, settled: Promise<unknown> }> {
  const settled = r.channel.call(inbound(overrides))
  settled.catch(() => {})
  await settle()
  return { id: callsOf(r.sent).at(-1)?.id ?? 0, settled }
}

describe('what the log says of a call to an integration that failed', () => {
  it('names the integration, the code and function, the code it ended with and the words it gave, for a function of a folder loaded for testing that refused', async () => {
    const r = rig({ principal: FOLDER })
    const { id, settled } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: false, code: 'denied', detail: 'alice.eth: the registry read was refused' })
    await expect(settled).rejects.toMatchObject({ code: 'denied' })
    expect(r.logged).toEqual([`[integration-host] ${FOLDER} ${NET}.getBlockHeight failed (denied): alice.eth: the registry read was refused`])
  })

  it('gives the words of a folder loaded for testing to nobody in a private session, as for an installed integration, and still names the call and the code', async () => {
    const r = rig({ principal: FOLDER, privateSession: true })
    const { id, settled } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: false, code: 'denied', detail: 'cannot reach secret.example' })
    await expect(settled).rejects.toMatchObject({ code: 'denied' })
    expect(r.logged).toEqual([`[integration-host] ${FOLDER} ${NET}.getBlockHeight failed (denied)`])
    expect(r.logged.join('\n')).not.toContain('secret.example')
  })

  it('names the call and the code of the same refusal by any other integration, and none of its words', async () => {
    const lookalikes = [
      integrationPrincipal('https://node.example', 'node'),
      // Names that lie under the unpacked name without being the host of a folder: a name of the person's own choosing, one label too deep, a plain-http host.
      integrationPrincipal('https://my-bank-secrets.unpacked.invalid', 'node'),
      integrationPrincipal('https://a.names-site-0a1b2c3d.unpacked.invalid', 'node'),
      integrationPrincipal('http://names-site-0a1b2c3d.unpacked.invalid', 'node')
    ]
    for (const principal of lookalikes) {
      expect(principal).not.toBeNull()
      const r = rig({ principal: principal ?? '' })
      const { id, settled } = await ask(r)
      r.channel.receive({ type: 'reply', id, ok: false, code: 'denied', detail: 'alice.eth: the registry read was refused' })
      await expect(settled).rejects.toMatchObject({ code: 'denied' })
      expect(r.logged, principal ?? '').toEqual([`[integration-host] ${principal ?? ''} ${NET}.getBlockHeight failed (denied)`])
    }
  })

  it('says only the code when the document gave no words, and cleans and cuts the words it did give to one line of the text-record limit', async () => {
    const r = rig({ principal: FOLDER })
    const bare = await ask(r)
    r.channel.receive({ type: 'reply', id: bare.id, ok: false, code: 'unavailable' })
    await expect(bare.settled).rejects.toMatchObject({ code: 'unavailable' })
    const long = await ask(r)
    r.channel.receive({ type: 'reply', id: long.id, ok: false, code: 'invalid', detail: `first\nsecond\t${'x'.repeat(MAX_FAILURE_DETAIL * 2)}` })
    await expect(long.settled).rejects.toMatchObject({ code: 'invalid' })
    expect(r.logged[0]).toBe(`[integration-host] ${FOLDER} ${NET}.getBlockHeight failed (unavailable)`)
    const line = r.logged[1] ?? ''
    expect(line.startsWith(`[integration-host] ${FOLDER} ${NET}.getBlockHeight failed (invalid): first second xxx`)).toBe(true)
    expect(line).not.toMatch(/[\n\t]/)
    expect(line.length - line.indexOf(': first')).toBeLessThanOrEqual(MAX_FAILURE_DETAIL + 2)
  })

  it('cuts the words of a failure at the length of a text record', () => {
    expect(MAX_FAILURE_DETAIL).toBe(MAX_TEXT_RECORD_LENGTH)
  })

  it('writes nothing for a call that succeeded or was withdrawn by the one who asked', async () => {
    const r = rig()
    const done = await ask(r)
    r.channel.receive({ type: 'reply', id: done.id, ok: true, value: 3 })
    await expect(done.settled).resolves.toBe(3)
    const leaving = new AbortController()
    const left = await ask(r, { signal: leaving.signal })
    leaving.abort()
    await expect(left.settled).rejects.toMatchObject({ code: 'closed' })
    expect(r.logged).toEqual([])
  })

  it('says a call timed out, and a late reply of the document adds nothing', async () => {
    const r = rig()
    const { id, settled } = await ask(r, { deadlineAt: Date.now() + 5_000 })
    await settle(5_000)
    await expect(settled).rejects.toMatchObject({ code: 'timeout' })
    r.channel.receive({ type: 'reply', id, ok: false, code: 'denied', detail: 'too late' })
    expect(r.logged).toEqual([`[integration-host] ${NODE} ${NET}.getBlockHeight failed (timeout): the integration did not answer before the call's deadline`])
  })

  it('says a call timed out when the router gave up on it at the deadline, which withdraws it, and says nothing for an asker that left before', async () => {
    const r = rig()
    const router = new AbortController()
    const waiting = await ask(r, { deadlineAt: Date.now() + 5_000, signal: router.signal })
    await settle(4_990)
    router.abort()
    await expect(waiting.settled).rejects.toMatchObject({ code: 'closed' })
    expect(r.logged).toEqual([`[integration-host] ${NODE} ${NET}.getBlockHeight failed (timeout): the integration did not answer before the call's deadline`])
    const asker = new AbortController()
    const early = await ask(r, { deadlineAt: Date.now() + 5_000, signal: asker.signal })
    await settle(1_000)
    asker.abort()
    await expect(early.settled).rejects.toMatchObject({ code: 'closed' })
    expect(r.logged).toHaveLength(1)
  })

  it('says the document never provided the code, which a developer whose script failed before `provide` reads', async () => {
    const r = rig({ provide: false, provideWaitMs: 1_000 })
    const refused = r.channel.call(inbound())
    refused.catch(() => {})
    await settle(1_000)
    await expect(refused).rejects.toMatchObject({ code: 'unavailable' })
    expect(r.logged).toEqual([`[integration-host] ${NODE} ${NET}.getBlockHeight failed (unavailable): the integration has not provided this code: its document did not call provide for it`])
  })
})

describe('what the log says of the install\'s own check of an integration', () => {
  it('writes what a function refuses a vector with as ordinary news that says it is the install\'s check, with the words for a folder loaded for testing', async () => {
    const r = rig({ principal: FOLDER, installCheck: true })
    const { id, settled } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: false, code: 'invalid', detail: 'not a .og name' })
    await expect(settled).rejects.toMatchObject({ code: 'invalid' })
    expect(r.logged).toEqual([`[integration-host] ${FOLDER} (install check) ${NET}.getBlockHeight refused (invalid): not a .og name`])
    expect(r.levels).toEqual(['log'])
  })

  it('gives the words of a folder\'s refusal to nobody in a private session, as for an installed integration, though the check names it', async () => {
    const r = rig({ principal: FOLDER, installCheck: true, privateSession: true })
    const { id, settled } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: false, code: 'invalid', detail: 'secret.example is not a .og name' })
    await expect(settled).rejects.toMatchObject({ code: 'invalid' })
    expect(r.logged).toEqual([`[integration-host] ${FOLDER} (install check) ${NET}.getBlockHeight refused (invalid)`])
    expect(r.levels).toEqual(['log'])
  })

  it('writes the words of a folder\'s refusal for the host that tests its update, as a Reload of the folder does, and for no other origin\'s test host', async () => {
    const tested = testPrincipal(unpackedOrigin('names-site-0a1b2c3d'), 'node') ?? ''
    expect(tested).not.toBe('')
    const r = rig({ principal: tested, installCheck: true, granted: false })
    const { id, settled } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: false, code: 'invalid', detail: 'not an address' })
    await expect(settled).rejects.toMatchObject({ code: 'invalid' })
    expect(r.logged).toEqual([`[integration-host] ${tested} (install check) ${NET}.getBlockHeight refused (invalid): not an address`])
    expect(r.levels).toEqual(['log'])
    for (const origin of ['https://node.example', 'https://my-bank-secrets.unpacked.invalid', 'http://names-site-0a1b2c3d.unpacked.invalid']) {
      const other = testPrincipal(origin, 'node') ?? ''
      const o = rig({ principal: other, installCheck: true, granted: false })
      const asked = await ask(o)
      o.channel.receive({ type: 'reply', id: asked.id, ok: false, code: 'invalid', detail: 'alice.eth is not an address' })
      await expect(asked.settled).rejects.toMatchObject({ code: 'invalid' })
      expect(o.logged, origin).toEqual([`[integration-host] ${other} (install check) ${NET}.getBlockHeight refused (invalid)`])
    }
  })

  it('gives the words of a folder\'s test host to nobody in a private session', async () => {
    const tested = testPrincipal(unpackedOrigin('names-site-0a1b2c3d'), 'node') ?? ''
    const r = rig({ principal: tested, installCheck: true, privateSession: true, granted: false })
    const { id, settled } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: false, code: 'invalid', detail: 'secret.example is not an address' })
    await expect(settled).rejects.toMatchObject({ code: 'invalid' })
    expect(r.logged).toEqual([`[integration-host] ${tested} (install check) ${NET}.getBlockHeight refused (invalid)`])
  })

  it('gives the words of any other integration\'s refusal to nobody, as a call of an installed one does not', async () => {
    const principal = integrationPrincipal('https://node.example', 'node') ?? ''
    const r = rig({ principal, installCheck: true })
    const { id, settled } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: false, code: 'invalid', detail: 'alice.eth is not a .og name' })
    await expect(settled).rejects.toMatchObject({ code: 'invalid' })
    expect(r.logged).toEqual([`[integration-host] ${principal} (install check) ${NET}.getBlockHeight refused (invalid)`])
    expect(r.levels).toEqual(['log'])
  })

  it('still warns of what the browser ended: a deadline the check\'s call missed is a real failure of the integration', async () => {
    const r = rig({ installCheck: true })
    const { settled } = await ask(r, { deadlineAt: Date.now() + 5_000 })
    await settle(5_000)
    await expect(settled).rejects.toMatchObject({ code: 'timeout' })
    expect(r.logged).toEqual([`[integration-host] ${NODE} ${NET}.getBlockHeight failed (timeout): the integration did not answer before the call's deadline`])
    expect(r.levels).toEqual(['warn'])
  })

  it('keeps an installed integration\'s refusals as failures, in warnings', async () => {
    const r = rig({ principal: FOLDER })
    const { id, settled } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: false, code: 'invalid', detail: 'not a .og name' })
    await expect(settled).rejects.toMatchObject({ code: 'invalid' })
    expect(r.logged).toEqual([`[integration-host] ${FOLDER} ${NET}.getBlockHeight failed (invalid): not a .og name`])
    expect(r.levels).toEqual(['warn'])
  })

  it('has the allowance of its own, and says in its own words that the rest are left out', async () => {
    const r = rig({ principal: FOLDER, installCheck: true })
    for (let line = 0; line < HOST_CONSOLE_LINES_PER_MINUTE + 5; line += 1) {
      const { id } = await ask(r)
      r.channel.receive({ type: 'reply', id, ok: false, code: 'invalid', detail: `vector ${String(line)}` })
    }
    expect(r.logged).toHaveLength(HOST_CONSOLE_LINES_PER_MINUTE + 1)
    expect(r.logged.at(-1)).toBe(`more lines about the install's check of ${FOLDER} are left out until the minute ends`)
    expect(new Set(r.levels)).toEqual(new Set(['log']))
  })
})

describe('what the log says of a request an integration made that was refused', () => {
  it('says a use that came back null, and why when the browser knows: nothing answers the code, or it is not granted', async () => {
    const none = rig({ granted: false })
    none.channel.receive({ type: 'use', id: 3, codes: [NET] })
    expect(none.logged).toEqual([`[integration-host] ${NODE} use(${NET}) -> null: not granted`])
    const nobody = rig({ eth: true, declared: { provides: [NET], uses: [NET, ETH, 'NAMES_0_3'] } })
    nobody.channel.receive({ type: 'use', id: 4, codes: ['NAMES_0_3'] })
    expect(nobody.logged).toEqual([`[integration-host] ${NODE} use(NAMES_0_3) -> null: unavailable, nothing answers this code`])
  })

  it('says a use that was refused, with the browser\'s words', () => {
    const r = rig({ declared: { provides: [NET], uses: [NET] } })
    r.channel.receive({ type: 'use', id: 2, codes: [ETH] })
    expect(r.logged).toEqual([`[integration-host] ${NODE} use(${ETH}) failed (denied): this code is not one the integration declares`])
  })

  it('writes nothing for a use that was answered with a handle', () => {
    const r = rig()
    r.channel.receive({ type: 'use', id: 4, codes: [NET] })
    expect(r.logged).toEqual([])
  })

  it('says a call it made that was refused, with the browser\'s words, and names no argument', async () => {
    const r = rig({ granted: false })
    r.channel.receive({ type: 'call-code', id: 9, code: NET, fn: 'getUTXOs', args: ['bc1-a-secret-address'] })
    await settle()
    expect(r.logged).toHaveLength(1)
    expect(r.logged[0]).toMatch(new RegExp(`^\\[integration-host\\] ${NODE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} call of ${NET}\\.getUTXOs failed \\(denied\\)`))
    expect(r.logged[0]).not.toContain('bc1-a-secret-address')
  })
})

describe('the allowance of those lines', () => {
  it('is twenty a minute for one host, then one line that says the rest are left out, and a new minute writes again', async () => {
    const r = rig({ principal: FOLDER })
    for (let line = 0; line < HOST_CONSOLE_LINES_PER_MINUTE + 15; line += 1) {
      const { id } = await ask(r)
      r.channel.receive({ type: 'reply', id, ok: false, code: 'unavailable', detail: `again ${String(line)}` })
    }
    expect(r.logged).toHaveLength(HOST_CONSOLE_LINES_PER_MINUTE + 1)
    expect(r.logged.at(-1)).toBe(`more lines about the calls of ${FOLDER} are left out until the minute ends`)
    await settle(60_000)
    const { id } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: false, code: 'denied', detail: 'a new minute' })
    expect(r.logged.at(-1)).toBe(`[integration-host] ${FOLDER} ${NET}.getBlockHeight failed (denied): a new minute`)
  })
})
