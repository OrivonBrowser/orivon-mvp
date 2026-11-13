import { createHash } from 'node:crypto'
import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeAbiParameters, encodeFunctionData, parseAbi, toFunctionSelector } from 'viem'
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { NameCallContract } from '../../../contracts/index.js'
import { canonicalJson } from '../../../standards/canonical-json.js'
import type { MixProvider } from '../../../trust/score-mix.js'
import type { ProvenRead, ProvenReadOptions } from '../../standards/builtin-providers/eth-net.js'
import { needsTwoPresses } from '../../shell/confirm-sheet/confirm-spec.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { HOLDER, IMPLEMENTATION, NAMESPACE, OTHER, REGISTRY, SIGNATURES, describing, nodeOver, plain, resolverOf } from '../../integrations/tests/name-call-world.js'
import type { Deployed } from '../../integrations/tests/name-call-world.js'
import { ORIGIN, installed, seeded } from '../../integrations/tests/support.js'
import { createNameCalls, nameCallHashOf } from '../name-call-context.js'
import type { NameCallDeps } from '../name-call-context.js'
import { nextSheet, SITE, walletFixture } from './wallet-fixture.js'
import type { FixtureOptions, WalletFixture } from './wallet-fixture.js'

const FIRST = 'Attila'
const SECOND = 'Kann'
const PRINCIPAL = integrationPrincipal(ORIGIN, 'demo') ?? ''
const HELD_BY = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const id = (address: string): string => `caip10:eip155:1:${address}`
const held = plain()

const labelOf = (label: string): `0x${string}` => `0x${Buffer.from(label).toString('hex').padEnd(64, '0')}`
const claimData = (label: string): Uint8Array => hexToBytes(encodeFunctionData({ abi: parseAbi(['function claim(bytes32 name)']), args: [labelOf(label)] } as never).slice(2))
const setTextData = (label: string, key: string, value: string): Uint8Array =>
  hexToBytes(encodeFunctionData({ abi: parseAbi(['function setText(bytes32 name, string key, string value)']), args: [labelOf(label), key, value] } as never).slice(2))
const addressWord = (address: string): Uint8Array => hexToBytes(`${'00'.repeat(12)}${address.slice(2)}`)
const stringAnswer = (text: string): Uint8Array => hexToBytes(encodeAbiParameters([{ type: 'string' }], [text]).slice(2))

/** What the person's node does: the world's code and slots, and the answer of each view the declaration reads. */
interface Node {
  readonly chain: NameCallDeps['chain']
  readonly asked: Array<{ readonly fn: string, readonly to: string, readonly data: string, readonly options: ProvenReadOptions }>
}

interface NodeOptions {
  readonly world?: Readonly<Record<string, Deployed>>
  readonly proven?: boolean
  readonly holder?: string
  readonly text?: string
  readonly deadlineMs?: number
  /** Answers nothing, ever: the node is out of reach. */
  readonly silent?: boolean
  /** Answers every read with a refusal: the person's node has no verified answer to give. */
  readonly refusing?: boolean
}

function nodeWith (options: NodeOptions = {}): Node {
  const base = nodeOver(options.world ?? { [REGISTRY]: held }, options.proven ?? true)
  const asked: Node['asked'] = []
  const provenRead = async (fn: string, args: readonly unknown[], over: ProvenReadOptions): Promise<ProvenRead> => {
    const transaction = fn === 'call' ? args[0] as { to: string, data: Uint8Array } : undefined
    asked.push({ fn, to: String(transaction?.to ?? args[0]), data: transaction === undefined ? '' : Buffer.from(transaction.data).toString('hex'), options: over })
    if (options.silent === true) return await new Promise<ProvenRead>(() => {})
    if (options.refusing === true) throw new Error('no provider can answer this call now')
    if (transaction === undefined) return await base.read(fn, args, over)
    const selector = Buffer.from(transaction.data.subarray(0, 4)).toString('hex')
    const value = selector === HOLDER_SELECTOR ? addressWord(options.holder ?? `0x${'00'.repeat(20)}`) : stringAnswer(options.text ?? '')
    return { value: { data: value, revert: null, offchainLookup: null }, proven: options.proven ?? true, block: 100 }
  }
  return { asked, chain: { provenRead, ...(options.deadlineMs === undefined ? {} : { deadlineMs: options.deadlineMs }) } }
}

const HOLDER_SELECTOR = ((): string => {
  const data = encodeFunctionData({ abi: parseAbi(['function holderOf(bytes32 name)']), args: [labelOf('x')] } as never)
  return data.slice(2, 10)
})()

interface World {
  readonly fixture: WalletFixture
  readonly node: Node
  readonly hash: string
}

interface WorldOptions extends NodeOptions {
  readonly entries?: readonly IntegrationEntry[]
  readonly contract?: NameCallContract
  readonly providers?: (hash: string) => readonly MixProvider[]
  readonly answerer?: string | undefined
  readonly revoked?: boolean
  readonly options?: FixtureOptions
}

/** A wallet whose person installed a name resolver that declares the contract `REGISTRY`, with the providers' say of it. */
async function worldOf (over: WorldOptions = {}): Promise<World> {
  const contract = over.contract ?? describing(held)
  const entries = over.entries ?? seeded(installed(resolverOf([contract]), NAMESPACE))
  const node = nodeWith(over)
  const hash = nameCallHashOf(contract)
  const nameCalls = createNameCalls({ entries: () => entries, revoked: () => over.revoked === true, answerer: () => 'answerer' in over ? over.answerer : PRINCIPAL, chain: node.chain })
  const fixture = await walletFixture({ nameCalls, ...over.options })
  fixture.scores.set(id(REGISTRY), 3)
  fixture.voices.set(id(REGISTRY), (over.providers ?? ((each) => [confirming(FIRST, each)]))(hash))
  return { fixture, node, hash }
}

const confirming = (name: string, hash: string | undefined, first = true): MixProvider => ({ name, first, says: { level: 3 }, ...(hash === undefined ? {} : { nameCalls: [hash] }) })

const transaction = (data: Uint8Array, value?: string): { to: string, data: Uint8Array, value?: string } => ({ to: REGISTRY, data, ...(value === undefined ? {} : { value }) })

async function sheetOf (fixture: WalletFixture, data: Uint8Array, value?: string) {
  fixture.auto.answer = 'reject'
  const tab = fixture.newTab(1)
  await fixture.call('ETH_0_1', 'signTransaction', [transaction(data, value)], { tab }).catch(() => undefined)
  return (await nextSheet(fixture)).spec
}

const nameCallLines = (fixture: WalletFixture): string[] => fixture.said.filter((line) => line.startsWith('[wallet] name call'))
const rowOf = (spec: Awaited<ReturnType<typeof sheetOf>>, label: string) => spec.facts.rows.find((row) => row.label === label)
const UNKNOWN = /^Contract call \(unknown function 0x[0-9a-f]{8}\)$/

describe('the sheet of a call to a contract a name system declared', () => {
  it('reads a confirmed call in the browser\'s words: the name, what it holds now by the browser\'s own proven read, and the shell\'s row naming who described it and who checked', async () => {
    const { fixture, node } = await worldOf({ holder: HELD_BY })
    const spec = await sheetOf(fixture, claimData('alice'))
    expect(spec.facts.headline).toBe('Register alice.demo')
    expect(rowOf(spec, 'Name')?.value).toBe('alice.demo')
    expect(rowOf(spec, 'Holder now')?.value).toBe(HELD_BY)
    expect(rowOf(spec, 'Described by')).toEqual({ label: 'Described by', value: `Demo names, checked by ${FIRST}`, shell: true })
    expect(spec.facts.chips).toEqual([{ kind: 'caution', text: 'This name already belongs to another address' }])
    expect(nameCallLines(fixture)).toEqual(['[wallet] name call claim-name by demo: now proven, code proven'])
    const reads = node.asked.filter((read) => read.fn === 'call')
    expect(reads.map((read) => read.to.toLowerCase())).toEqual([REGISTRY])
    expect(reads[0]?.data).toBe(`${HOLDER_SELECTOR}${Buffer.from('alice').toString('hex').padEnd(64, '0')}`)
    expect(node.asked.every((read) => read.options.onBehalfOf === SITE)).toBe(true)
  })

  it('shows the new value and the old one of a record, each cleaned, and names the key in the headline only when it is a plain one', async () => {
    const { fixture } = await worldOf({ text: 'https://old.example' })
    const spec = await sheetOf(fixture, setTextData('alice', 'url', 'https://new.example'))
    expect(spec.facts.headline).toBe('Change the url record of alice.demo')
    expect(rowOf(spec, 'Record')?.value).toBe('url')
    expect(rowOf(spec, 'Now')?.value).toBe('"https://old.example"')
    expect(rowOf(spec, 'New')?.value).toBe('"https://new.example"')
  })

  it('marks every value it read "(not verified)" when the node did not prove the code and the answers, and says so in the log', async () => {
    const { fixture } = await worldOf({ proven: false, holder: HELD_BY })
    const spec = await sheetOf(fixture, claimData('alice'))
    expect(spec.facts.headline).toBe('Register alice.demo')
    expect(rowOf(spec, 'Holder now')?.value).toBe(`${HELD_BY} (not verified)`)
    expect(nameCallLines(fixture)).toEqual(['[wallet] name call claim-name by demo: now unproven, code unproven'])
  })

  it('keeps the risk, the operation score and the presses it has with no integration installed', async () => {
    const withDeclaration = await worldOf({ holder: HELD_BY })
    const read = await sheetOf(withDeclaration.fixture, claimData('alice'))
    const without = await walletFixture()
    without.scores.set(id(REGISTRY), 3)
    without.voices.set(id(REGISTRY), [confirming(FIRST, undefined)])
    const plainSheet = await sheetOf(without, claimData('alice'))
    expect(plainSheet.facts.headline).toMatch(UNKNOWN)
    expect(read.facts.headline).toBe('Register alice.demo')
    expect(read.risk).toBe(plainSheet.risk)
    expect(read.operationScore).toEqual(plainSheet.operationScore)
    expect(needsTwoPresses(read)).toBe(needsTwoPresses(plainSheet))
    expect(nameCallLines(without)).toEqual([])
  })

  it('keeps its own headline when a provider also explains the function, with the provider\'s words in their own block', async () => {
    const { fixture } = await worldOf({ holder: HELD_BY })
    fixture.explains.set(id(REGISTRY), [{ by: FIRST, functions: [{ selector: toFunctionSelector('claim(bytes32)'), signature: 'claim(bytes32)', params: ['name'], does: 'Takes {name}', movesValue: false, grantsPower: false }] }])
    const spec = await sheetOf(fixture, claimData('alice'))
    expect(spec.facts.headline).toBe('Register alice.demo')
    expect(rowOf(spec, 'Holder now')?.value).toBe(HELD_BY)
    expect(spec.explained).toMatchObject({ by: FIRST, signature: 'claim(name)' })
    expect(fixture.said.some((line) => line.startsWith('[sheet-words] explained by'))).toBe(true)
  })
})

describe('what leaves the sheet as it is today, and what the log says', () => {
  const todays = async (over: WorldOptions, data = claimData('alice'), value?: string) => {
    const { fixture } = await worldOf(over)
    const spec = await sheetOf(fixture, data, value)
    expect(spec.facts.headline).toMatch(UNKNOWN)
    expect(spec.facts.rows.some((row) => row.label === 'Described by')).toBe(false)
    return { fixture, spec }
  }

  it('does not read a declaration no provider confirms: none asked, or one that judged the contract and does not list its hash', async () => {
    expect(nameCallLines((await todays({ providers: () => [] })).fixture)).toEqual(['[wallet] name call not read: unconfirmed'])
    expect(nameCallLines((await todays({ providers: () => [confirming(FIRST, undefined)] })).fixture)).toEqual(['[wallet] name call not read: unconfirmed'])
    expect(nameCallLines((await todays({ providers: () => [confirming(FIRST, `sha256:${'ab'.repeat(32)}`)] })).fixture)).toEqual(['[wallet] name call not read: unconfirmed'])
  })

  it('does not read a declaration one provider the person uses is silent about, or is still asking about', async () => {
    const silent = await todays({ providers: (hash) => [confirming(FIRST, hash), { name: SECOND, first: false, says: 'not-judged' }] })
    expect(nameCallLines(silent.fixture)).toEqual(['[wallet] name call not read: some-silent'])
    const asking = await todays({ providers: (hash) => [confirming(FIRST, hash), { name: SECOND, first: false, says: 'asking' }] })
    expect(nameCallLines(asking.fixture)).toEqual(['[wallet] name call not read: pending'])
  })

  it('reads a declaration both providers the person uses confirm, and names both', async () => {
    const { fixture } = await worldOf({ providers: (hash) => [confirming(FIRST, hash), confirming(SECOND, hash, false)] })
    const spec = await sheetOf(fixture, claimData('alice'))
    expect(rowOf(spec, 'Described by')?.value).toBe(`Demo names, checked by ${FIRST}, ${SECOND}`)
  })

  it('does not read a call whose contract another integration answers for, or whose integration is off or turned off by Orivon', async () => {
    const other = await todays({ answerer: 'integration:https://other.example#names' })
    expect(nameCallLines(other.fixture)).toEqual(['[wallet] name call not read: answerer-elsewhere'])
    const none = await todays({ answerer: undefined })
    expect(nameCallLines(none.fixture)).toEqual(['[wallet] name call not read: answerer-elsewhere'])
    const off = await todays({ entries: seeded(installed(resolverOf([describing(held)]), NAMESPACE)).map((entry) => ({ ...entry, state: 'off' as const })) })
    expect(nameCallLines(off.fixture)).toEqual(['[wallet] name call not read: answerer-elsewhere'])
    const revoked = await todays({ revoked: true })
    expect(nameCallLines(revoked.fixture)).toEqual(['[wallet] name call not read: answerer-elsewhere'])
  })

  it('does not read a call that sends coin', async () => {
    const sent = await todays({}, claimData('alice'), '0x16345785d8a0000')
    expect(nameCallLines(sent.fixture)).toEqual(['[wallet] name call not read: value-sent'])
  })

  it('does not read a call whose data is not the canonical encoding of the declared function, and says so', async () => {
    const short = await todays({}, claimData('alice').subarray(0, 20))
    expect(nameCallLines(short.fixture)).toEqual(['[wallet] name call not read: not-canonical'])
  })

  it('does not read a name that is not a lower-case ASCII label', async () => {
    const odd = await todays({}, hexToBytes(encodeFunctionData({ abi: parseAbi(['function claim(bytes32 name)']), args: [`0x${'ff'.repeat(32)}`] } as never).slice(2)))
    expect(nameCallLines(odd.fixture)).toEqual(['[wallet] name call not read: name-unreadable'])
  })

  it('does not say anything of a call to a contract no declaration names', async () => {
    const { fixture } = await worldOf({})
    fixture.auto.answer = 'reject'
    await fixture.call('ETH_0_1', 'signTransaction', [{ to: OTHER, data: claimData('alice') }], { tab: fixture.newTab(1) }).catch(() => undefined)
    expect((await nextSheet(fixture)).spec.facts.headline).toMatch(UNKNOWN)
    expect(nameCallLines(fixture)).toEqual([])
  })
})

describe('when the code at the contract is not the code that was checked', () => {
  const changed = plain(SIGNATURES, [0x60, 0x01, 0x50])

  it('draws today\'s sheet with a danger chip, and says code-changed, when the contract\'s code is not the declared code', async () => {
    const { fixture } = await worldOf({ world: { [REGISTRY]: changed } })
    const spec = await sheetOf(fixture, claimData('alice'))
    expect(spec.facts.headline).toMatch(UNKNOWN)
    expect(spec.facts.chips).toEqual([{ kind: 'danger', text: 'This contract changed since it was checked: effect unknown' }])
    expect(spec.facts.rows.some((row) => row.label === 'Described by')).toBe(false)
    expect(nameCallLines(fixture)).toEqual(['[wallet] name call not read: code-changed'])
  })

  it('says implementation-changed when the proxy\'s implementation slot or its code is not the declared one', async () => {
    const behind = describing(held, { implementation: { address: IMPLEMENTATION, codeHash: describing(held).codeHash } })
    const unchanged: Deployed = { code: held.code, implementation: IMPLEMENTATION }
    const moved: Deployed = { code: held.code, implementation: OTHER }
    const proxied = async (deployed: Deployed) => {
      const { fixture } = await worldOf({ contract: behind, world: { [REGISTRY]: deployed, [IMPLEMENTATION]: held } })
      return { fixture, spec: await sheetOf(fixture, claimData('alice')) }
    }
    const ok = await proxied(unchanged)
    expect(ok.spec.facts.headline).toBe('Register alice.demo')
    const slotMoved = await proxied(moved)
    expect(slotMoved.spec.facts.headline).toMatch(UNKNOWN)
    expect(slotMoved.spec.facts.chips[0]).toEqual({ kind: 'danger', text: 'This contract changed since it was checked: effect unknown' })
    expect(nameCallLines(slotMoved.fixture)).toEqual(['[wallet] name call not read: implementation-changed'])
  })

  it('draws today\'s sheet and says code-unread when the node gave no answer about the code', async () => {
    const { fixture } = await worldOf({ refusing: true })
    const spec = await sheetOf(fixture, claimData('alice'))
    expect(spec.facts.headline).toMatch(UNKNOWN)
    expect(nameCallLines(fixture)).toEqual(['[wallet] name call not read: code-unread'])
  })

  it('waits for a node that never answers no longer than the deadline, and then draws today\'s sheet', async () => {
    const { fixture } = await worldOf({ silent: true, deadlineMs: 40 })
    const began = Date.now()
    const spec = await sheetOf(fixture, claimData('alice'))
    expect(Date.now() - began).toBeLessThan(4_000)
    expect(spec.facts.headline).toMatch(UNKNOWN)
    expect(nameCallLines(fixture)).toEqual(['[wallet] name call not read: code-unread'])
  })

  it('reads the call when the node proved the code but gave no answer for what it holds now, with the row saying so', async () => {
    const { node } = await worldOf({ holder: HELD_BY })
    const ask = node.chain.provenRead
    const answering = { ...node.chain, provenRead: async (fn: string, args: readonly unknown[], options: ProvenReadOptions) => { if (fn === 'call') throw new Error('no answer'); return await ask(fn, args, options) } }
    const reads = createNameCalls({ entries: () => seeded(installed(resolverOf([describing(held)]), NAMESPACE)), revoked: () => false, answerer: () => PRINCIPAL, chain: answering })
    const unread = await walletFixture({ nameCalls: reads })
    unread.scores.set(id(REGISTRY), 3)
    unread.voices.set(id(REGISTRY), [confirming(FIRST, nameCallHashOf(describing(held)))])
    const spec = await sheetOf(unread, claimData('alice'))
    expect(spec.facts.headline).toBe('Register alice.demo')
    expect(rowOf(spec, 'Holder now')?.value).toBe('the browser could not read it')
    expect(spec.facts.chips).toEqual([{ kind: 'caution', text: 'The browser could not read what it holds now' }])
    expect(nameCallLines(unread)).toEqual(['[wallet] name call claim-name by demo: now unread, code proven'])
  })
})

describe('the hash a provider confirms', () => {
  it('is the SHA-256 of the entry\'s canonical JSON, `sha256:` before the digits, so a change to the entry is another hash', () => {
    const entry = describing(held)
    expect(nameCallHashOf(entry)).toBe(`sha256:${createHash('sha256').update(canonicalJson(JSON.parse(JSON.stringify(entry)))).digest('hex')}`)
    expect(nameCallHashOf({ ...entry, namespace: '.other' })).not.toBe(nameCallHashOf(entry))
    expect(nameCallHashOf({ ...entry, functions: [...entry.functions].reverse() })).not.toBe(nameCallHashOf(entry))
    expect(HOLDER.signature).toBe('holderOf(bytes32)')
  })
})
