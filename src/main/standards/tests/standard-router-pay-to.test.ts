// The account a name is paid to, as the router answers NAMES_PAY_0_1 payTo: a coin type that names a coin this build can check, one answerer whose failure ends
// the call, and an answer that is an account of the coin asked, written in its canonical text. resolve's own walk is untouched.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { ProviderOutcomes } from '../../../integrations/strikes.js'
import { topLevel } from '../../../standards/call-context.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { ORIGIN, installed, profile } from '../../integrations/tests/support.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { createRegistryProviders } from '../registry-providers.js'
import { createStandardRouter, isUnreadableAnswer } from '../standard-router.js'
import type { CodeProvider, ProviderTable } from '../standard-router.js'
import { createStandardsService } from '../standards-service.js'

const PAY = 'NAMES_PAY_0_1'
const NAMES = 'NAMES_0_1'
const SITE = 'https://shop.example'
const NAME = 'shop.fixturens'
const never = new AbortController().signal
const registry = createStandardRegistry(OFFICIAL_MODULES).asView()
const LOWER = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const CHECKSUMMED = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const WRONG_CHECKSUM = '0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const BITCOIN = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const TESTNET_BITCOIN = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'
const provenance = { by: 'Fixture names', proven: false }

let noted: NewProblem[]
beforeEach(() => {
  noted = []
  setProblemNoter((problem) => { noted.push(problem); return 'note' })
})
afterEach(() => { setProblemNoter(() => undefined) })

interface Asked { readonly fn: string, readonly args: readonly unknown[] }

/** A provider of the names codes for `.fixturens` that answers with `answer` (or throws what it returns, when `answer` is a function) and keeps what it was asked. */
function resolver (id: string, answer: unknown, asked: Asked[] = []): CodeProvider {
  return {
    id, name: id, where: 'this computer', codes: [PAY, NAMES], keys: ['.fixturens'],
    call: async (_code, fn, args) => {
      asked.push({ fn, args })
      if (typeof answer === 'function') return await (answer as () => Promise<unknown>)()
      return answer
    }
  }
}

const account = (recipient: string | null) => ({ recipient, provenance })

function routerOver (providers: readonly CodeProvider[], outcomes?: ProviderOutcomes) {
  const table: ProviderTable = { providersFor: () => providers, coreFor: () => [] }
  return createStandardRouter({ registry, providers: table, now: Date.now, ...(outcomes === undefined ? {} : { outcomes: () => outcomes }) })
}

const payTo = (router: ReturnType<typeof routerOver>, name: string, coinType: number) =>
  router.forBroker.call({ ...topLevel(SITE, Date.now(), 10_000), code: PAY, fn: 'payTo', args: [name, coinType] }, never)

/** The answer of a call, or the error it ended with. */
async function outcome (call: Promise<unknown>): Promise<unknown> {
  return await call.then((value) => value, (error: unknown) => error)
}

describe('the coin a name is paid on', () => {
  it.each([0x80000000, 0x80000001, 1, 501])('ends a call for coin type %d invalid before any provider is asked', async (coinType) => {
    const asked: Asked[] = []
    const refused = await outcome(payTo(routerOver([resolver('first', account(LOWER), asked)]), NAME, coinType))
    expect(refused).toMatchObject({ code: 'invalid' })
    expect(asked).toEqual([])
  })

  it.each([0, 60, 0x80000064])('asks a provider for coin type %d', async (coinType) => {
    const asked: Asked[] = []
    await outcome(payTo(routerOver([resolver('first', account(null), asked)]), NAME, coinType))
    expect(asked).toEqual([{ fn: 'payTo', args: [NAME, coinType] }])
  })

  it('counts each refused coin type for the report by code and function, never by the name or the coin', async () => {
    await outcome(payTo(routerOver([resolver('first', account(null))]), NAME, 0x80000001))
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'standards', code: 'argument-form' })
    expect(JSON.stringify(noted)).not.toContain('fixturens')
    expect(JSON.stringify(noted)).not.toContain(String(0x80000001))
  })
})

describe('the one provider that answers', () => {
  it('ends the call unavailable when the first provider is unavailable, and never asks the second', async () => {
    const second: Asked[] = []
    const router = routerOver([resolver('first', async () => { throw fail('unavailable', 'down') }), resolver('second', account(LOWER), second)])
    expect(await outcome(payTo(router, NAME, 60))).toMatchObject({ code: 'unavailable' })
    expect(second).toEqual([])
  })

  it('ends the call timeout when the first provider times out, and never asks the second', async () => {
    const second: Asked[] = []
    const router = routerOver([resolver('first', async () => { throw fail('timeout', 'slow') }), resolver('second', account(LOWER), second)])
    expect(await outcome(payTo(router, NAME, 60))).toMatchObject({ code: 'timeout' })
    expect(second).toEqual([])
  })

  it('ends the call unavailable when the first provider crashes, and never asks the second', async () => {
    const second: Asked[] = []
    const router = routerOver([resolver('first', async () => { throw new Error('boom') }), resolver('second', account(LOWER), second)])
    expect(await outcome(payTo(router, NAME, 60))).toMatchObject({ code: 'unavailable' })
    expect(second).toEqual([])
  })

  it('answers null when the first provider answers null, and never asks the second', async () => {
    const second: Asked[] = []
    const router = routerOver([resolver('first', account(null)), resolver('second', account(LOWER), second)])
    expect(await outcome(payTo(router, NAME, 60))).toEqual(account(null))
    expect(second).toEqual([])
  })

  it('ends the call unavailable when the outcomes say the first provider is not to be asked, and never asks the second', async () => {
    const first: Asked[] = []
    const second: Asked[] = []
    const outcomes: ProviderOutcomes = { asked: (id) => id !== 'first', answered: () => {}, missed: () => {} }
    const router = routerOver([resolver('first', account(LOWER), first), resolver('second', account(LOWER), second)], outcomes)
    expect(await outcome(payTo(router, NAME, 60))).toMatchObject({ code: 'unavailable' })
    expect(first).toEqual([])
    expect(second).toEqual([])
  })

  it('counts a call that ended at its first provider for the report, by code and function', async () => {
    const router = routerOver([resolver('first', async () => { throw fail('unavailable', 'down') }), resolver('second', account(LOWER))])
    await outcome(payTo(router, NAME, 60))
    expect(noted).toEqual([expect.objectContaining({ area: 'standards', code: 'sole-answerer' })])
    expect(JSON.stringify(noted)).not.toContain('fixturens')
  })

  it('leaves the walk of resolve as it was: the second provider answers when the first is unavailable', async () => {
    const second: Asked[] = []
    const router = routerOver([resolver('first', async () => { throw fail('unavailable', 'down') }), resolver('second', { ownerDefault: null, records: [], provenance }, second)])
    const answer = await outcome(router.forBroker.call({ ...topLevel(SITE, Date.now(), 10_000), code: NAMES, fn: 'resolve', args: [NAME] }, never))
    expect(answer).toEqual({ ownerDefault: null, records: [], provenance })
    expect(second).toHaveLength(1)
  })
})

describe('the answer', () => {
  const answerTo = async (coinType: number, recipient: string | null) => await outcome(payTo(routerOver([resolver('first', account(recipient))]), NAME, coinType))

  it('writes a lower-case account in EIP-55 case', async () => {
    expect(await answerTo(60, LOWER)).toEqual(account(CHECKSUMMED))
    expect(await answerTo(0x80000064, LOWER)).toEqual(account(CHECKSUMMED))
  })

  it('keeps an account whose checksum is right, and one written in upper case', async () => {
    expect(await answerTo(60, CHECKSUMMED)).toEqual(account(CHECKSUMMED))
    expect(await answerTo(60, `0x${LOWER.slice(2).toUpperCase()}`)).toEqual(account(CHECKSUMMED))
  })

  it('refuses a mixed-case account with a wrong checksum as an answer the router could not read', async () => {
    const refused = await answerTo(60, WRONG_CHECKSUM)
    expect(refused).toMatchObject({ code: 'invalid' })
    expect(isUnreadableAnswer(refused)).toBe(true)
  })

  it('reads the zero account as null', async () => {
    expect(await answerTo(60, `0x${'0'.repeat(40)}`)).toEqual(account(null))
  })

  it('answers a mainnet Bitcoin address for coin 0, in lower case', async () => {
    expect(await answerTo(0, BITCOIN)).toEqual(account(BITCOIN))
    expect(await answerTo(0, BITCOIN.toUpperCase())).toEqual(account(BITCOIN))
  })

  it.each([
    ['a testnet Bitcoin address', 0, TESTNET_BITCOIN],
    ['a Bitcoin address for an EVM coin', 60, BITCOIN],
    ['an Ethereum account for Bitcoin', 0, LOWER],
    ['a value that is no account', 60, 'shop.fixturens'],
    ['an over-long value', 60, `0x${'a'.repeat(120)}`],
    ['an account one digit short', 60, LOWER.slice(0, -1)]
  ])('refuses %s as invalid, and counts it for the report without the value', async (_label, coinType, value) => {
    const refused = await answerTo(coinType, value)
    expect(refused).toMatchObject({ code: 'invalid' })
    expect(isUnreadableAnswer(refused)).toBe(true)
    expect(noted).toEqual([{ area: 'standards', summary: 'A provider answered payTo of NAMES_PAY_0_1 in a form the standard does not allow.', code: 'answer-form' }])
    expect(JSON.stringify(noted)).not.toContain(value.slice(2, 12))
  })

  it('does not ask a second provider after a wrong answer from the first', async () => {
    const second: Asked[] = []
    const router = routerOver([resolver('first', account(WRONG_CHECKSUM)), resolver('second', account(LOWER), second)])
    expect(await outcome(payTo(router, NAME, 60))).toMatchObject({ code: 'invalid' })
    expect(second).toEqual([])
  })
})

describe('an answer from an installed resolver', () => {
  beforeEach(() => { vi.useRealTimers() })

  it('is credited to the row as the person knows it, and is proven as the resolver said, whatever name it wrote and in whatever case it wrote the account', async () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({ integrations: service, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code) })
    standards.providers.govern(table)
    expect(service.install(installed({ type: 'name-resolution', id: 'mine', name: 'MINE', namespaces: ['.fixturens'], codes: [NAMES, PAY] }, '.fixturens')).ok).toBe(true)
    standards.providers.add(resolver('mine-adapter', { recipient: LOWER, provenance: { by: "Orivon's ENS resolver", proven: true, block: 5 } }))
    table.bind(`${ORIGIN}#mine`, 'mine-adapter')
    const answer = await standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: PAY, fn: 'payTo', args: [NAME, 60] }, never)
    expect(answer).toEqual({ recipient: CHECKSUMMED, provenance: { by: 'MINE', proven: true, block: 5 } })
  })
})
