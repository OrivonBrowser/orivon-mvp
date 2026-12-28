// A name resolver that declares the signing and the broadcast of Ethereum is refused them by the rules for an integration that answers sites. When it declares them as optional it is added
// without them: the install question says so, the record and the broker hold neither, the entry cannot turn them on, and an update that adds them leaves them off. When it declares them as
// required it is refused as before. The install is the one every way of adding an integration goes through (a site, a catalogue, a folder loaded for testing, a pinned site, a shipped packet).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { entryCommands } from '../entry-commands.js'
import type { DetailReply } from '../entry-commands.js'
import type { InstallRunResult } from '../install-runner.js'
import { useGroupSettings } from '../use-groups.js'
import { ORIGIN, createRig, refusingNodes } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { resolverOf } from './name-call-world.js'
import { updatesRig } from './updates-rig.js'

const READ = 'ETH_NET_0_1_READONLY'
const KEYS = 'ETH_0_1'
const SEND = 'ETH_NET_0_1'
const ID = `${ORIGIN}#demo`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'demo') ?? ''
const FILES = { 'resolver.html': '<!doctype html><title>resolver</title>' }
const KEYS_WORDS = 'A rule of this version refuses ETH_0_1 to a name resolution.'
const SEND_WORDS = 'A rule of this version refuses ETH_NET_0_1 to a name resolution.'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); vi.restoreAllMocks() })

const use = (code: string, optional: boolean): { code: string, optional?: true, why: string } => ({ code, ...(optional ? { optional: true as const } : {}), why: 'Needed.' })
/** A resolver that reads, and also names the signing and the broadcast that would change a record. */
const resolver = (optional: boolean, reads = true): Integration => resolverOf(undefined, { entry: 'resolver.html', uses: [...(reads ? [use(READ, false)] : []), use(KEYS, optional), use(SEND, optional)] }) as Integration

function site (declaration: Integration): { readonly made: Rig, readonly run: () => Promise<InstallRunResult>, readonly up: ReturnType<typeof updatesRig> } {
  const made = createRig({ site: { integrations: [declaration], files: FILES } })
  rigs.push(made)
  const up = updatesRig(made, { nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
  return { made, run: async () => await up.runner.install({ hintedUrl: ORIGIN }), up }
}

const commandsOf = (made: Rig): ReturnType<typeof entryCommands> => entryCommands(made.integrations, { titleOf: () => undefined, healthOf: () => ({ status: 'working' as const }), connectionOf: async () => 'not rated' as const, siteGrants: () => [], restarts: new Map(), useGroups: useGroupSettings({ view: made.registry.view }, () => ({ use: made.use })) }, () => {})
const groupsOf = (made: Rig, code: string): readonly string[] => made.registry.view.groupsFor(code)
const granted = (made: Rig, code: string): readonly string[] => groupsOf(made, code).filter((group) => made.ledger.has(PRINCIPAL, code, group))
const recordCodes = (made: Rig): readonly string[] => made.integrations.grants.get(PRINCIPAL)?.uses.map((each) => each.code) ?? []

describe('a resolver that declares the signing and the broadcast of Ethereum as optional', () => {
  it('is added without them, and the question says a rule of this version refuses each', async () => {
    const { made, run } = site(resolver(true))
    expect(await run()).toMatchObject({ outcome: 'installed', ids: [ID] })
    expect(made.asked).toHaveLength(1)
    expect(made.asked[0]?.facts).toEqual(expect.arrayContaining([KEYS_WORDS, SEND_WORDS]))
    // Nothing of them is offered as a row the person could switch on, and the read it cannot do without is.
    expect((made.asked[0]?.choices ?? []).filter((choice) => choice.tag === KEYS || choice.tag === SEND || choice.detail?.includes(KEYS) === true)).toEqual([])
    expect((made.asked[0]?.choices ?? []).some((choice) => choice.tag === 'Required' || choice.fixed === true)).toBe(true)
  })

  it('holds neither in the record of what was accepted nor in the broker, so what the resolver asks of them is denied', async () => {
    const { made, run } = site(resolver(true))
    await run()
    expect(recordCodes(made)).toEqual([READ])
    expect(granted(made, KEYS)).toEqual([])
    expect(granted(made, SEND)).toEqual([])
    expect(granted(made, READ).length).toBeGreaterThan(0)
    expect(() => made.use.authorizePrincipal(PRINCIPAL, KEYS, 'signTransaction', [])).toThrow(/denied|not granted/i)
    expect(() => made.use.authorizePrincipal(PRINCIPAL, SEND, 'sendRawTransaction', [new Uint8Array(1)])).toThrow(/denied|not granted/i)
    expect(made.use.handleForPrincipal(PRINCIPAL, KEYS, { provided: true })).toBeNull()
    expect(made.use.handleForPrincipal(PRINCIPAL, SEND, { provided: true })).toBeNull()
  })

  it('cannot be given them afterwards in its entry: the rows are not switches, whatever the person presses', async () => {
    const { made, run } = site(resolver(true))
    await run()
    const commands = commandsOf(made)
    for (const code of [KEYS, SEND]) {
      for (const group of groupsOf(made, code)) expect(commands.setUseGroup(ID, code, group, true), `${code} ${group}`).toMatchObject({ ok: false })
    }
    expect(granted(made, KEYS)).toEqual([])
    expect(granted(made, SEND)).toEqual([])
  })

  it('cannot be given the half of the pair its record holds, and the entry says which rule leaves it off', async () => {
    const { made, run } = site(resolver(true))
    await run()
    const record = made.integrations.grants.get(PRINCIPAL)
    if (record === undefined) throw new Error('the install kept no record')
    // A record can hold a use an install would leave off: holding it does not make it the person's to turn on.
    made.integrations.grants.put({ ...record, uses: [...record.uses, { code: KEYS, groups: [] }] })
    const commands = commandsOf(made)
    for (const group of groupsOf(made, KEYS)) expect(commands.setUseGroup(ID, KEYS, group, true), group).toMatchObject({ ok: false })
    expect(granted(made, KEYS)).toEqual([])
    const reply = await commands.entry(ID) as Extract<DetailReply, { entry: unknown }>
    const rows = reply.entry.uses.find((each) => each.code === KEYS)?.groups ?? []
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.leftOff === KEYS_WORDS && !row.switchable)).toBe(true)
  })

  it('says what it left off when it reads nothing, so no row of the question is about a use it keeps', async () => {
    const { made, run } = site(resolver(true, false))
    expect(await run()).toMatchObject({ outcome: 'installed' })
    expect(made.asked[0]?.facts).toEqual(expect.arrayContaining([KEYS_WORDS, SEND_WORDS]))
    expect(recordCodes(made)).toEqual([])
  })
})

describe('the same uses declared as required', () => {
  it('still refuse the integration, and nothing is asked or written', async () => {
    const { made, run } = site(resolver(false))
    const result = await run()
    expect(result.outcome).toBe('refused')
    expect(result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []).toContain('sends-out')
    expect(made.asked).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.integrations.grants.list()).toEqual([])
  })

  it('leave off only the optional one when its pair is required: the rule is met by that and the required one stays', async () => {
    // The rule that refuses a name resolution the person's keys (`egress-keys`, `reach-checks.ts:73`, whatever else it declares) is about the keys: the key use is what a refusal is about, so it is the one left off.
    const declaration = resolverOf(undefined, { entry: 'resolver.html', uses: [use(READ, false), use(KEYS, true), use(SEND, false)] }) as Integration
    const { made, run } = site(declaration)
    expect(await run()).toMatchObject({ outcome: 'installed' })
    expect(recordCodes(made)).toEqual([READ, SEND])
    expect(granted(made, KEYS)).toEqual([])
    expect(granted(made, SEND).length).toBeGreaterThan(0)
    expect(made.asked[0]?.facts).toEqual(expect.arrayContaining([KEYS_WORDS]))
    expect(made.asked[0]?.facts).not.toContain(SEND_WORDS)
  })

  it('refuse the whole integration, leaving nothing off, when the key use is required and only the broadcast is optional: a rule refuses the keys to it alone', async () => {
    const declaration = resolverOf(undefined, { entry: 'resolver.html', uses: [use(READ, false), use(KEYS, false), use(SEND, true)] }) as Integration
    const { made, run } = site(declaration)
    const result = await run()
    expect(result.outcome).toBe('refused')
    expect(result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []).toEqual(expect.arrayContaining(['egress-keys', 'sends-out']))
    expect(made.asked).toEqual([])
    expect(made.integrations.grants.list()).toEqual([])
  })
})

const READS_ONLY = (): Integration => resolverOf(undefined, { entry: 'resolver.html', uses: [use(READ, false)] }) as Integration

describe('an update that adds the signing and the broadcast as optional', () => {
  it('moves the integration to the new version and leaves them off, saying so in the question', async () => {
    const { made, run, up } = site(READS_ONLY())
    expect(await run()).toMatchObject({ outcome: 'installed' })
    expect(recordCodes(made)).toEqual([READ])
    made.asked.length = 0

    made.serve({ version: '2.0.0', integrations: [resolver(true)], files: FILES })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked[0]?.facts).toEqual(expect.arrayContaining([KEYS_WORDS, SEND_WORDS]))
    expect(recordCodes(made)).toEqual([READ])
    expect(granted(made, KEYS)).toEqual([])
    expect(granted(made, SEND)).toEqual([])
    expect(() => made.use.authorizePrincipal(PRINCIPAL, KEYS, 'signTransaction', [])).toThrow(/denied|not granted/i)
    expect(made.integrations.entries().find((entry) => entry.id === ID)?.declaration?.uses?.map((each) => each.code)).toEqual([READ, KEYS, SEND])
  })

  it('takes away a use the integration held that it now reports as left off, with the one it adds', async () => {
    // A resolver is refused the keys alone, so what it held is the broadcast, which a rule refuses it only beside the keys the update adds.
    const { made, run, up } = site(resolverOf(undefined, { entry: 'resolver.html', uses: [use(READ, false), use(SEND, true)] }) as Integration)
    expect(await run()).toMatchObject({ outcome: 'installed' })
    expect(recordCodes(made)).toEqual([READ, SEND])
    expect(granted(made, SEND).length).toBeGreaterThan(0)
    made.asked.length = 0

    made.serve({ version: '2.0.0', integrations: [resolver(true)], files: FILES })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked[0]?.facts).toEqual(expect.arrayContaining([KEYS_WORDS, SEND_WORDS]))
    expect(recordCodes(made)).toEqual([READ])
    expect(granted(made, KEYS)).toEqual([])
    expect(granted(made, SEND)).toEqual([])
    expect(() => made.use.authorizePrincipal(PRINCIPAL, SEND, 'sendRawTransaction', [new Uint8Array(1)])).toThrow(/denied|not granted/i)
    expect(made.use.handleForPrincipal(PRINCIPAL, SEND, { provided: true })).toBeNull()
  })

  it('leaves the broker holding what the record lists when the update fails and its undo of the records fails too', async () => {
    const { made, run, up } = site(resolverOf(undefined, { entry: 'resolver.html', uses: [use(READ, false), use(SEND, true)] }) as Integration)
    expect(await run()).toMatchObject({ outcome: 'installed' })
    expect(granted(made, SEND).length).toBeGreaterThan(0)
    made.serve({ version: '2.0.0', integrations: [resolver(true)], files: FILES })
    const put = made.integrations.grants.putAll.bind(made.integrations.grants)
    vi.spyOn(made.integrations.grants, 'putAll').mockImplementation((records) => { if (records.some((record) => record.version === '1.0.0')) throw new Error('disk full'); put(records) })
    vi.spyOn(made.use, 'grantPrincipal').mockImplementationOnce(() => { throw new Error('ledger refused') })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })

    // The record stays as the update wrote it: it lists the read and not the use the update reported as left off, and the broker holds exactly that.
    expect(made.integrations.grants.get(PRINCIPAL)?.version).toBe('2.0.0')
    expect(recordCodes(made)).toEqual([READ])
    expect(granted(made, READ).length).toBeGreaterThan(0)
    expect(granted(made, KEYS)).toEqual([])
    expect(granted(made, SEND)).toEqual([])
  })

  it('is refused as before when the pair it adds is required', async () => {
    const { made, run, up } = site(READS_ONLY())
    expect(await run()).toMatchObject({ outcome: 'installed' })
    made.serve({ version: '2.0.0', integrations: [resolver(false)], files: FILES })
    expect(await up.updates.check(ORIGIN)).not.toMatchObject({ outcome: 'updated' })
    expect(recordCodes(made)).toEqual([READ])
    expect(granted(made, KEYS)).toEqual([])
  })
})
