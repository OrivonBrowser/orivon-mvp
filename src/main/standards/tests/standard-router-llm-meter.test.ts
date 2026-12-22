// What the router counts of a call of `LLM_0_1` that ends with no report of what it used, read over the official module: the module's text says it counts
// 50,000 for each picture, whichever message holds it, besides the request's other bytes, its bound and what the provider adds to every call.
import { describe, expect, it } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import type { CodeGrantStorage, PersistedCodeGrant } from '../../../broker/grants/code-grant-storage.js'
import { MeterLedger } from '../../../broker/grants/meter-ledger.js'
import type { MeterRow, MeterStorage } from '../../../broker/grants/meter-storage.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { topLevel } from '../../../standards/call-context.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'

const CODE = 'LLM_0_1'
const SITE = 'https://bisq.eth'
const ASSISTANT = integrationPrincipal(SITE, 'assistant') ?? ''
const never = new AbortController().signal
const PER_PICTURE = 50_000

const memory = <Row>() => {
  const files = new Map<string, readonly Row[]>()
  return { read: (principal: string) => files.get(principal), write: (principal: string, rows: readonly Row[]) => { files.set(principal, rows) }, delete: (principal: string) => { files.delete(principal) }, listPrincipals: () => [...files.keys()] }
}

/** The overhead of a provider that adds its own prompt and tool listings to each request. */
const METER_OVERHEAD = 7_000

/** The browser half over the official module, with a budget no call here can spend, and one provider that sends one item and waits to be cancelled. */
function build (overhead?: number, reply: () => AsyncGenerator<unknown, unknown> = async function * () { yield { type: 'text', text: 'a' }; await new Promise(() => {}) }) {
  const meter = new MeterLedger({ storage: memory<MeterRow>() as MeterStorage, now: Date.now })
  const grants = new CodeGrantLedger({ storage: memory<PersistedCodeGrant>() as CodeGrantStorage, now: Date.now, onForget: (principal) => { meter.forget(principal) } })
  const registry = createOfficialRegistry()
  const use = createUseCapability({ ledger: grants, standards: registry, now: Date.now, canonical: (origin) => origin, meter })
  const answer = { decision: 'remembered' as const, groups: [{ code: CODE, groups: ['respond'], budgets: { respond: 100_000_000 } }] }
  use.grant(SITE, use.plan(SITE, [CODE]), answer)
  use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), answer, { askedAtInstall: true })
  const provider: CodeProvider = {
    id: 'p',
    name: 'p',
    where: 'this computer',
    codes: [CODE],
    ...(overhead === undefined ? {} : { meterOverhead: overhead }),
    async call () {
      return reply() as never
    }
  }
  const router = createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === CODE ? [provider] : [], coreFor: () => [] }, now: Date.now, budgets: () => use.budgets })
  /** Counts what a call of `request` is held to when the page leaves after the first item. */
  const counted = async (request: unknown): Promise<number> => {
    const stream = await router.forBroker.stream({ ...topLevel(SITE, Date.now(), 20_000), code: CODE, fn: 'respond', args: [request] }, never)
    await stream.next()
    stream.cancel()
    return meter.used(SITE, CODE, 'respond')
  }
  /** Makes a call that fails before anything is read and says what it cost the caller. */
  const refused = async (request: unknown): Promise<{ code: string, used: number }> => {
    const call = { ...topLevel(SITE, Date.now(), 20_000), code: CODE, fn: 'respond', args: [request] }
    const code = await router.forBroker.stream(call, never).then(async (stream) => await stream.next()).then(() => 'none', (error: unknown) => (error as { code: string }).code)
    return { code, used: meter.used(SITE, CODE, 'respond') }
  }
  return { counted, refused }
}

const picture = (length: number): { type: 'image', mediaType: string, data: Uint8Array } => ({ type: 'image', mediaType: 'image/png', data: new Uint8Array(length) })
const asking = (...input: unknown[]): unknown => ({ maxOutputTokens: 1, input })
const user = (...parts: unknown[]): unknown => ({ role: 'user', parts })
const call = { role: 'assistant', parts: [{ type: 'toolCall', id: 'c1', name: 'shot', arguments: '{}' }] }
const result = (...parts: unknown[]): unknown => ({ role: 'tool', toolCallId: 'c1', parts })
const text = (words: string): unknown => ({ type: 'text', text: words })

describe('a call of LLM_0_1 that ends with no report', () => {
  it('counts 50,000 more for each picture of a tool\'s result, whatever its length, as for one of a user\'s message', async () => {
    const none = await build().counted(asking(user(text('look')), call, result(text('the page'))))
    const one = await build().counted(asking(user(text('look')), call, result(text('the page'), picture(100))))
    const two = await build().counted(asking(user(text('look')), call, result(text('the page'), picture(100), picture(900_000))))
    const mine = await build().counted(asking(user(text('look'), picture(100)), call, result(text('the page'))))
    expect(one - none).toBeGreaterThanOrEqual(PER_PICTURE)
    expect(one - none).toBeLessThan(PER_PICTURE + 200)
    expect(two - one).toBeGreaterThanOrEqual(PER_PICTURE)
    expect(two - one).toBeLessThan(PER_PICTURE + 200)
    expect(mine - none, 'a picture counts the same wherever it is').toBeGreaterThanOrEqual(PER_PICTURE)
    expect(mine - none).toBeLessThan(PER_PICTURE + 200)
  })

  it('counts what the provider adds to every call besides, and the Claude Code provider adds its own', async () => {
    const request = asking(user(text('look')), call, result(text('the page'), picture(100)))
    const plain = await build().counted(request)
    const claude = await build(METER_OVERHEAD).counted(request)
    expect(claude - plain).toBe(METER_OVERHEAD)
    expect(claude).toBeGreaterThanOrEqual(PER_PICTURE + METER_OVERHEAD + 1)
  })
})

describe('a call of LLM_0_1 its provider ends before the first item', () => {
  const request = asking(user(text('look')))
  const failing = (code: string) => async function * () { throw Object.assign(new Error('no'), { code }) }

  it.each(['limit', 'invalid'])('costs the caller nothing when the provider ends it with %s', async (code) => {
    expect(await build(1000, failing(code)).refused(request)).toEqual({ code, used: 0 })
  })

  it('still counts at its bound when what the provider sent breaks the shape of the code', async () => {
    const { code, used } = await build(undefined, async function * () { yield 4 }).refused(asking(user(text('look'))))
    expect(used === 0 ? code : 'counted').toBe('counted')
  })
})
