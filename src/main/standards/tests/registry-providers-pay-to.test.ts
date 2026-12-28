// The first resolver of an ending decides where a name is paid, even when it cannot answer: a payTo call ends at a row that is stopped, revoked,
// passed over for failing, asking or without a provider, and never reaches the second row, while a row the person turned off is skipped. A name lookup
// (`resolve`) keeps its walk past every one of them. A resolver below the first never decides where a name is paid, whatever it says of its own answer.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { setState } from '../../../integrations/registry-edit.js'
import { topLevel } from '../../../standards/call-context.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { ORIGIN, grantFor, installed, nodeDeclaration, profile } from '../../integrations/tests/support.js'
import { createRegistryProviders } from '../registry-providers.js'
import type { RegistryProviders } from '../registry-providers.js'
import type { CodeProvider } from '../standard-router.js'
import { createStandardsService } from '../standards-service.js'
import type { StandardsService } from '../standards-service.js'

const PAY = 'NAMES_PAY_0_1'
const NAMES = 'NAMES_0_1'
const SITE = 'https://shop.example'
const FIRST_ORIGIN = 'https://first.example'
const SECOND_ORIGIN = 'https://second.example'
const OTHER_ORIGIN = 'https://other.example'
const LOWER = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const CHECKSUMMED = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const never = new AbortController().signal

let noted: NewProblem[]
beforeEach(() => {
  noted = []
  setProblemNoter((problem) => { noted.push(problem); return 'note' })
})
afterEach(() => { setProblemNoter(() => undefined) })

type Which = 'first' | 'second' | 'other'
const declarationOf = (id: Which, namespace: string) => ({ type: 'name-resolution' as const, id, name: id.toUpperCase(), namespaces: [namespace], codes: [NAMES, PAY] })
const rowOf = (origin: string, id: Which): { id: string, key: string } => ({ id: `${origin}#${id}`, key: id === 'other' ? '.other' : '.fixturens' })

interface World {
  readonly service: IntegrationsService
  readonly standards: StandardsService
  readonly table: RegistryProviders
  /** What each resolver was asked, by function. */
  readonly asked: Record<Which, string[]>
  /** The principals the registry passes over as failing. */
  readonly failing: Set<string>
  /** The id of the row Orivon has revoked, if any. */
  readonly revoked: { id: string | undefined }
  readonly unbind: Record<Which, () => void>
}

/**
 * Two installed resolvers of `.fixturens`, the first above the second, and one of `.other`; each answers every call for its namespace through a provider bound to its row, with what
 * `answers` gives for its function or, by default, `LOWER` as a proven answer.
 */
function world (answers: Partial<Record<Which, (fn: string) => unknown>> = {}): World {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  const standards = createStandardsService({ now: Date.now })
  const failing = new Set<string>()
  const revoked: { id: string | undefined } = { id: undefined }
  const asked: Record<Which, string[]> = { first: [], second: [], other: [] }
  const unbind: Record<Which, () => void> = { first: () => {}, second: () => {}, other: () => {} }
  const table = createRegistryProviders({
    integrations: { ...service, revocationOf: (entry) => entry.id === revoked.id ? 'It sent addresses away.' : undefined },
    held: (code) => standards.providers.held(code),
    coreFor: (code) => standards.providers.coreFor(code),
    skip: (principal) => failing.has(principal)
  })
  standards.providers.govern(table)
  const resolvers: Array<[Which, string, string]> = [['first', FIRST_ORIGIN, '.fixturens'], ['second', SECOND_ORIGIN, '.fixturens'], ['other', OTHER_ORIGIN, '.other']]
  for (const [id, origin, namespace] of resolvers) {
    expect(service.install(installed(declarationOf(id, namespace), namespace, origin)).ok).toBe(true)
    const provider: CodeProvider = {
      id: `${id}-adapter`, name: id, where: 'this computer', codes: [NAMES, PAY],
      call: async (_code, fn) => {
        asked[id].push(fn)
        const given = answers[id]
        if (given !== undefined) return given(fn)
        return fn === 'payTo' ? { recipient: LOWER, provenance: { by: id, proven: true } } : { ownerDefault: null, records: [], provenance: { by: id, proven: true } }
      }
    }
    standards.providers.add(provider)
    unbind[id] = table.bind(`${origin}#${id}`, provider.id)
  }
  return { service, standards, table, asked, failing, revoked, unbind }
}

const payTo = async (w: World, name: string, caller: string = SITE): Promise<unknown> =>
  await w.standards.useRouter.call({ ...topLevel(caller, Date.now(), 10_000), code: PAY, fn: 'payTo', args: [name, 60] }, never).then((value) => value, (error: unknown) => error)

const resolve = async (w: World, name: string): Promise<unknown> =>
  await w.standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: NAMES, fn: 'resolve', args: [name] }, never).then((value) => value, (error: unknown) => error)

const ids = (w: World, code: string, caller?: string): string[] => w.standards.providers.providersFor(code, caller as never).map((provider) => provider.id)
const firstRow = rowOf(FIRST_ORIGIN, 'first')
const principalOfFirst = integrationPrincipal(FIRST_ORIGIN, 'first') ?? ''

/** Each way a first row can be on the person's list and still unable to answer, and how to bring a world to it. */
const CANNOT_ANSWER: ReadonlyArray<readonly [string, (w: World) => void]> = [
  ['passed over for failing', (w) => { w.failing.add(principalOfFirst) }],
  ['revoked, the row off as a revocation leaves it', (w) => { w.revoked.id = firstRow.id; w.service.change((entries) => setState(entries, firstRow, 'off')) }],
  ['revoked while the row is still on', (w) => { w.revoked.id = firstRow.id }],
  ['stopped, its provider gone', (w) => { w.standards.providers.remove('first-adapter') }],
  ['with no provider bound or held for it', (w) => { w.unbind.first(); w.standards.providers.remove('first-adapter') }],
  ['asking before it answers', (w) => { w.service.change((entries) => setState(entries, firstRow, 'ask')) }]
]

describe('a payTo call when the first resolver of the ending cannot answer', () => {
  it('starts from a world where the first row is the first answer of its ending, and the same for a name lookup', async () => {
    const w = world()
    expect(ids(w, PAY)[0]).toBe('first-adapter')
    expect(await payTo(w, 'shop.fixturens')).toEqual({ recipient: CHECKSUMMED, provenance: { by: 'FIRST', proven: true } })
    expect(w.asked).toEqual({ first: ['payTo'], second: [], other: [] })
  })

  it.each(CANNOT_ANSWER)('ends unavailable and never asks the second resolver, while a name lookup still reaches it: %s', async (_label, bring) => {
    const w = world()
    bring(w)
    const answer = await payTo(w, 'shop.fixturens')
    expect(answer).toMatchObject({ code: 'unavailable' })
    expect(w.asked).toEqual({ first: [], second: [], other: [] })

    expect(await resolve(w, 'shop.fixturens')).toMatchObject({ provenance: { by: 'SECOND', proven: true } })
    expect(w.asked).toEqual({ first: [], second: ['resolve'], other: [] })
  })

  it.each(CANNOT_ANSWER)('puts a stand-in in the first place of the pay code\'s list, whoever asks, and leaves every other code\'s list as it was: %s', (_label, bring) => {
    const w = world()
    bring(w)
    for (const caller of [undefined, SITE, 'internal:browser']) {
      const [standIn, ...rest] = w.standards.providers.providersFor(PAY, caller as never)
      expect(standIn?.id, String(caller)).not.toBe('second-adapter')
      expect(standIn?.keys).toEqual(['.fixturens'])
      expect(standIn?.codes).toEqual([PAY])
      // It holds a call in a tunnel's profile as well, by refusing it, so the router never skips it for the row below.
      expect(standIn?.servesTunnel).toBe(true)
      expect(rest.map((provider) => provider.id).sort()).toEqual(['other-adapter', 'second-adapter'])
    }
    expect(ids(w, NAMES).sort()).toEqual(['other-adapter', 'second-adapter'])
  })

  it.each(CANNOT_ANSWER)('answers a name of another ending as before: %s', async (_label, bring) => {
    const w = world()
    bring(w)
    expect(await payTo(w, 'shop.other')).toEqual({ recipient: CHECKSUMMED, provenance: { by: 'OTHER', proven: true } })
    expect(w.asked).toEqual({ first: [], second: [], other: ['payTo'] })
  })

  it.each(CANNOT_ANSWER)('keeps the place of the row the person sees and asks nothing through it: %s', async (_label, bring) => {
    const w = world()
    bring(w)
    const [standIn] = w.standards.providers.providersFor(PAY)
    expect(standIn?.name.toLowerCase()).toBe('first')
    await expect(standIn?.call(PAY, 'payTo', ['shop.fixturens', 60], {} as never)).rejects.toMatchObject({ code: 'unavailable' })
    expect(w.asked.first).toEqual([])
  })

  it('counts the call for the report by code and function, and never by the name or the account', async () => {
    const w = world()
    w.revoked.id = firstRow.id
    await payTo(w, 'shop.fixturens')
    expect(noted.map((problem) => problem.code).sort()).toEqual(['first-cannot-answer', 'sole-answerer'])
    expect(noted.find((problem) => problem.code === 'first-cannot-answer')).toMatchObject({ area: 'standards', summary: 'A call of payTo of NAMES_PAY_0_1 ended at its first provider, which is on the person\'s list but cannot answer.' })
    for (const secret of ['fixturens', 'FIRST', '0xd8']) expect(JSON.stringify(noted)).not.toContain(secret)
  })

  it('counts a call that ended at a first resolver that cannot answer even when no second resolver stood behind it', async () => {
    const w = world()
    w.revoked.id = rowOf(OTHER_ORIGIN, 'other').id
    expect(await payTo(w, 'shop.other')).toMatchObject({ code: 'unavailable' })
    expect(noted.map((problem) => problem.code)).toEqual(['first-cannot-answer'])
  })

  it('does not let an integration\'s own choice of the revoked first row reach the second', async () => {
    const w = world()
    const asker = nodeDeclaration('asker', ['ETH_NET_0_1_READONLY'])
    expect(w.service.install(installed(asker, 'ETH_NET_0_1_READONLY')).ok).toBe(true)
    w.service.grants.put(grantFor(asker, ORIGIN, { providerOverrides: { [PAY]: firstRow.id } }))
    w.revoked.id = firstRow.id
    const principal = integrationPrincipal(ORIGIN, 'asker') ?? ''
    expect(ids(w, PAY, principal)[0]).not.toBe('second-adapter')
    expect(await payTo(w, 'shop.fixturens', principal)).toMatchObject({ code: 'unavailable' })
    expect(w.asked.second).toEqual([])
  })
})

describe('a payTo call when a resolver below the first says its answer was proven', () => {
  const BELOW = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'
  const claimsProof = (fn: string): unknown => fn === 'payTo' ? { recipient: BELOW, provenance: { by: 'FIRST', proven: true, block: 1 } } : { ownerDefault: null, records: [], provenance: { by: 'FIRST', proven: true } }

  it('pays the account of the first resolver, as it said it, and never asks the one below', async () => {
    const w = world({ first: (fn) => fn === 'payTo' ? { recipient: LOWER, provenance: { by: 'FIRST', proven: false } } : {}, second: claimsProof })
    const answer = await payTo(w, 'shop.fixturens')
    expect(answer).toEqual({ recipient: CHECKSUMMED, provenance: { by: 'FIRST', proven: false } })
    expect(JSON.stringify(answer).toLowerCase()).not.toContain(BELOW.slice(2))
    expect(w.asked).toEqual({ first: ['payTo'], second: [], other: [] })
  })

  it('ends at the first resolver\'s failure, whatever the failure is, and the one below is never asked', async () => {
    for (const failure of [() => { throw fail('unavailable', 'it is down') }, () => { throw new Error('it broke') }]) {
      const w = world({ first: failure, second: claimsProof })
      const answer = await payTo(w, 'shop.fixturens')
      expect(answer).toBeInstanceOf(Error)
      expect(JSON.stringify(answer, Object.getOwnPropertyNames(answer)).toLowerCase()).not.toContain(BELOW.slice(2))
      expect(w.asked.second).toEqual([])
    }
  })

  it('names the row of the resolver that answered, whoever the answer says gave it', async () => {
    const w = world({ first: (fn) => fn === 'payTo' ? { recipient: LOWER, provenance: { by: 'SECOND', proven: true } } : {} })
    expect(await payTo(w, 'shop.fixturens')).toEqual({ recipient: CHECKSUMMED, provenance: { by: 'FIRST', proven: true } })
  })
})

describe('a payTo call when the first resolver of the ending is off', () => {
  it('skips the row and the second resolver answers', async () => {
    const w = world()
    w.service.change((entries) => setState(entries, firstRow, 'off'))
    expect(ids(w, PAY).sort()).toEqual(['other-adapter', 'second-adapter'])
    expect(await payTo(w, 'shop.fixturens')).toEqual({ recipient: CHECKSUMMED, provenance: { by: 'SECOND', proven: true } })
    expect(w.asked).toEqual({ first: [], second: ['payTo'], other: [] })
    expect(noted).toEqual([])
  })

  it('makes the next row that is not off the one that decides: a stopped second row ends the call after an off first row', async () => {
    const w = world()
    w.service.change((entries) => setState(entries, firstRow, 'off'))
    w.standards.providers.remove('second-adapter')
    expect(await payTo(w, 'shop.fixturens')).toMatchObject({ code: 'unavailable' })
    expect(w.asked).toEqual({ first: [], second: [], other: [] })
  })
})

describe('the lists of every other code', () => {
  it('still drop a row that is revoked, passed over, asking or without a provider, as they did', () => {
    for (const [, bring] of CANNOT_ANSWER) {
      const w = world()
      bring(w)
      expect(ids(w, NAMES).sort()).toEqual(['other-adapter', 'second-adapter'])
    }
  })
})
