import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration, NameCallContract } from '../../../contracts/index.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import type { ProvenRead } from '../../standards/routed-proven-read.js'
import { confirmedBy } from '../../../trust/operation-mix.js'
import type { MixProvider } from '../../../trust/score-mix.js'
import { nameCallHashOf } from '../../wallet/name-call-context.js'
import { buildInstallPlan } from '../install-plan.js'
import { createInstallRunner } from '../install-runner.js'
import { installedOf, planUpdate } from '../update-plan.js'
import type { InstallRunDeps, InstallRunResult } from '../install-runner.js'
import { add } from '../../../integrations/registry-edit.js'
import { ORIGIN, createRig, refusingNodes } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'
import { installed, OTHER_ORIGIN } from './support.js'
import { FUNCTIONS, NAMESPACE, OTHER, REGISTRY, SIGNATURES, describing, nodeOver, plain, resolverOf } from './name-call-world.js'
import type { Deployed } from './name-call-world.js'

const FILES = { 'resolver.html': '<!doctype html><title>resolver</title>' }
const ROW = 'Reads calls to 2 contracts on Ethereum for .demo names, once your Web3 Score providers check it'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); vi.restoreAllMocks() })

const held = plain()
const WORLD: Record<string, Deployed> = { [REGISTRY]: held, [OTHER]: held }
const honest = (): readonly NameCallContract[] => [describing(held), describing(held, { address: OTHER })]
const withPage = (declaration: Integration): Integration => ({ ...declaration, entry: 'resolver.html' }) as Integration

/** A site that offers `integrations`, a node that answers over `world`, and a runner that can reach a page resolver. */
function install (integrations: readonly Integration[], world: Readonly<Record<string, Deployed>> = WORLD, chain?: InstallRunDeps['chain']): { readonly made: Rig, readonly run: () => Promise<InstallRunResult> } {
  const made = createRig({ site: { integrations: integrations.map(withPage), files: FILES }, chain: chain ?? { provenRead: nodeOver(world).read } })
  rigs.push(made)
  const runner = createInstallRunner({ ...made.deps, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
  return { made, run: async () => await runner.install({ hintedUrl: ORIGIN }) }
}

const refusalOf = (result: InstallRunResult): { readonly code: string, readonly words: string } | undefined => {
  const first = result.outcome === 'refused' ? result.refusals[0] : undefined
  return first === undefined ? undefined : { code: first.code, words: first.words }
}

/** Nothing of the install is left, and nobody was asked. */
function expectUntouched (made: Rig): void {
  expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  expect(made.integrations.grants.list()).toEqual([])
  expect(made.asked).toEqual([])
}

describe('adding a name resolver that declares the contracts of its name system', () => {
  it('adds it after one question that says what the signing sheet will read, and keeps the declaration the person saw', async () => {
    const { made, run } = install([resolverOf(honest())])
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#demo`] })
    expect(made.asked).toHaveLength(1)
    const row = made.asked[0]?.choices?.find((choice) => choice.message.startsWith('Reads calls to'))
    expect(row).toMatchObject({ message: ROW, fixed: true, tag: 'Required', risk: 'low' })
    expect(row?.detail).toBeUndefined()
    const principal = integrationPrincipal(ORIGIN, 'demo') ?? ''
    expect(made.integrations.grants.get(principal)?.grants).toEqual([
      { id: 'name-resolution', risk: 6, optional: false, on: true },
      { id: 'name-calls', risk: 3, optional: false, on: true }
    ])
    const installed = made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#demo`)
    expect(installed?.declaration).toMatchObject({ contracts: honest() })
  })

  it('adds a resolver that declares no contracts with no such row', async () => {
    const { made, run } = install([resolverOf(undefined)])
    expect(await run()).toMatchObject({ outcome: 'installed' })
    expect(made.asked[0]?.choices?.some((choice) => choice.message.startsWith('Reads calls to'))).toBe(false)
    expect(made.integrations.grants.get(integrationPrincipal(ORIGIN, 'demo') ?? '')?.grants).toEqual([{ id: 'name-resolution', risk: 6, optional: false, on: true }])
  })

  it('adds it when the node does not answer, the contracts unchecked, with the same question', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const unreachable = async (): Promise<ProvenRead> => { throw new Error('no node') }
    const { made, run } = install([resolverOf(honest())], WORLD, { provenRead: unreachable })
    expect(await run()).toMatchObject({ outcome: 'installed' })
    expect(made.asked[0]?.choices?.some((choice) => choice.message === ROW)).toBe(true)
  })

  it('adds it, unchecked, in a build that has no node to ask', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const made = createRig({ site: { integrations: [withPage(resolverOf(honest()))], files: FILES } })
    rigs.push(made)
    const runner = createInstallRunner({ ...made.deps, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
    expect(await runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  })

  it.each([
    ['claims transfer(address,uint256)', () => {
      const claiming = { signature: 'transfer(address,uint256)', shape: 'give-name' as const, args: [{ role: 'account' as const }, { role: 'token' as const }] }
      const code = plain([...SIGNATURES, 'transfer(address,uint256)'])
      return { world: { [REGISTRY]: code }, contracts: [describing(code, { functions: [...FUNCTIONS, claiming] })], code: 'contract-declaration', words: 'it claims a function the wallet reads itself' }
    }],
    ['names code that is not the code at its address', () => ({ world: { [REGISTRY]: plain([...SIGNATURES, 'extra(bytes32)']) }, contracts: [describing(held)], code: 'contract-code', words: 'its code is not the code it names' })],
    ['names a function that is not in the code', () => {
      const thin = plain(SIGNATURES.filter((signature) => signature !== 'claim(bytes32)'))
      return { world: { [REGISTRY]: thin }, contracts: [describing(thin)], code: 'contract-code', words: 'a function it names is not in the code' }
    }],
    ['declares an ending the integration does not serve', () => ({ world: WORLD, contracts: [describing(held, { namespace: '.other' })], code: 'contract-declaration', words: 'it is for an ending this integration does not serve' })],
    ['is a proxy with a beacon', () => {
      const proxy = plain([], [0x5a, 0xf4])
      return { world: { [REGISTRY]: { ...proxy, implementation: OTHER, beacon: OTHER }, [OTHER]: held }, contracts: [describing(proxy, { implementation: { address: OTHER, codeHash: describing(held).codeHash } })], code: 'contract-code', words: 'hands calls to a beacon' }
    }]
  ])('refuses the whole install, with nothing written and nobody asked, for a declaration that %s', async (_what, build) => {
    const { world, contracts, code, words } = build()
    const { made, run } = install([resolverOf(contracts), { type: 'search', id: 'search', name: 'Site search', url: 'https://search.example/?q=%s' }], world)
    const result = await run()
    expect(refusalOf(result)?.code).toBe(code)
    expect(refusalOf(result)?.words).toContain(words)
    expect(refusalOf(result)?.words.startsWith('Demo names was not added. Its declaration of')).toBe(true)
    expectUntouched(made)
  })

  it('refuses a second integration of the same site that declares a contract the first declares, and names the first', async () => {
    const { made, run } = install([resolverOf(honest()), resolverOf([describing(held)], { id: 'second', name: 'Second names' })])
    const result = await run()
    expect(refusalOf(result)).toEqual({ code: 'contract-declaration', words: 'Second names was not added. Its declaration of the contract at 0x1111...1111 is refused: it is declared already by Demo names.' })
    expectUntouched(made)
  })

  it('refuses an integration that declares a contract another site\'s installed integration declares, and keeps the installed one as it was', async () => {
    const { made, run } = install([resolverOf([describing(held, { address: OTHER })])])
    const first = resolverOf(honest(), { id: 'first', name: 'First names' })
    expect(made.integrations.change((rows) => add(rows, installed(first, NAMESPACE, OTHER_ORIGIN))).ok).toBe(true)
    const result = await run()
    expect(refusalOf(result)?.words).toBe('Demo names was not added. Its declaration of the contract at 0x2222...2222 is refused: it is declared already by First names.')
    expect(made.asked).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)).toEqual([`${OTHER_ORIGIN}#first`])
  })

  it('plans the row from the declaration the loader read, in the words the question shows', async () => {
    const made = createRig({ site: { integrations: [withPage(resolverOf(honest()))], files: FILES } })
    rigs.push(made)
    const planned = await buildInstallPlan(made.deps, { hintedUrl: ORIGIN })
    expect(planned.ok && planned.plan.items[0]?.grants.map((grant) => grant.words)).toEqual(["Looks up the records of names, and can make a node contact a server a name's contract chooses", ROW])
  })
})

describe('a new version of a name resolver that declares contracts', () => {
  const ALT = '.second'
  const widened = (contracts: readonly NameCallContract[]): Integration => withPage(resolverOf(contracts, { namespaces: [NAMESPACE, ALT] }))

  /** The honest resolver added through the updates rig, so its publisher is recorded, then the site serving `next`; the node answers over `WORLD` throughout. */
  async function installedThenServing (next: Integration, accepted: readonly NameCallContract[] = [describing(held)]) {
    const made = createRig({ site: { integrations: [withPage(resolverOf(accepted))], files: FILES }, chain: { provenRead: nodeOver(WORLD).read } })
    rigs.push(made)
    const up = updatesRig(made, { skipRunnableGate: true, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    made.serve({ version: '2.0.0', integrations: [next], files: FILES })
    return { made, up }
  }

  it('refuses the update, in words about an update, for a contract whose code is not the code it names', async () => {
    const forged = describing(plain([...SIGNATURES, 'extra(bytes32)']), { address: OTHER, namespace: ALT })
    const { made, up } = await installedThenServing(widened([describing(held), forged]))
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'refused', words: ['Demo names was not updated, so nothing of this site was. Its declaration of the contract at 0x2222...2222 is refused: its code is not the code it names.'] })
    expect(made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#demo`)?.declaration).toMatchObject({ namespaces: [NAMESPACE] })
  })

  it('updates when the contracts it keeps are its own and the ones it adds are borne out', async () => {
    const { made, up } = await installedThenServing(widened([describing(held), describing(held, { address: OTHER, namespace: ALT })]))
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#demo`)?.declaration).toMatchObject({ namespaces: [NAMESPACE, ALT] })
  })

  const claimOnly = describing(held, { functions: [FUNCTIONS[0]!] })
  const contractsOf = (made: Rig): readonly NameCallContract[] => (made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#demo`)?.declaration as { readonly contracts?: readonly NameCallContract[] } | undefined)?.contracts ?? []
  const listing = (...entries: readonly NameCallContract[]): readonly MixProvider[] => [{ name: 'Fixture provider', first: true, says: { level: 3 }, nameCalls: entries.map(nameCallHashOf) }]

  it('reads a change of only its contracts as a move that asks nothing and applies nothing, so the contracts the person accepted stay the ones a signing sheet reads', async () => {
    const { made, up } = await installedThenServing(withPage(resolverOf([describing(held)])), [claimOnly])
    const read = await buildInstallPlan({ ...made.deps, skipRunnableGate: true }, { hintedUrl: ORIGIN })
    if (!read.ok) throw new Error('unreadable')
    const plan = planUpdate(made.deps, installedOf(made.integrations.entries(), ORIGIN), read.plan)
    expect(plan.items.map((item) => item.kind)).toEqual(['moved'])
    expect([plan.asks, plan.refusals]).toEqual([false, []])
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(made.asked).toEqual([])
    expect(contractsOf(made)).toEqual([claimOnly])
  })

  it('applies a changed contract that comes with a widening the person took, after the install checks, and no provider has confirmed the contract it became', async () => {
    const changed = describing(held)
    const { made, up } = await installedThenServing(widened([changed, describing(held, { address: OTHER, namespace: ALT })]), [claimOnly])
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    const [now] = contractsOf(made)
    expect(now).toEqual(changed)
    expect(confirmedBy(nameCallHashOf(now!), listing(claimOnly))).toEqual({ kind: 'dormant', why: 'unconfirmed' })
    expect(confirmedBy(nameCallHashOf(now!), listing(changed))).toEqual({ kind: 'confirmed', by: ['Fixture provider'] })
  })

  it('keeps a contract an update leaves as it was confirmed by the providers that confirmed it, and leaves the contract it adds unconfirmed', async () => {
    const added = describing(held, { address: OTHER, namespace: ALT })
    const { made, up } = await installedThenServing(widened([claimOnly, added]), [claimOnly])
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    const [kept, now] = contractsOf(made)
    expect([kept, now]).toEqual([claimOnly, added])
    expect(confirmedBy(nameCallHashOf(kept!), listing(claimOnly))).toEqual({ kind: 'confirmed', by: ['Fixture provider'] })
    expect(confirmedBy(nameCallHashOf(now!), listing(claimOnly))).toEqual({ kind: 'dormant', why: 'unconfirmed' })
  })
})
