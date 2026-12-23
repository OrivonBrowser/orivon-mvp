// The sheet of a call to a contract a name system declared, over the whole path: the wallet hands the installed Crypto what it knows beside the bytes (which declaration, whether
// its integration answers for the namespace, what each provider said) and draws the answer as the Crypto's words. The reading itself is tested in the Crypto's package.
import { toFunctionSelector } from 'viem'
import { describe, expect, it } from 'vitest'
import { claimData, HELD_BY, OTHER, REGISTRY } from '../../../packages/wallet/eth/told/tests/world.js'
import { needsTwoPresses } from '../../shell/confirm-sheet/confirm-spec.js'
import { confirming, FIRST, id, nameCallLines, resolverEntries, SECOND, toldWorld, UNKNOWN } from './told-world-support.js'
import type { ToldWorldOptions } from './told-world-support.js'
import { describing, held } from '../../../packages/wallet/eth/told/tests/world.js'
import { FIXTURE_CRYPTO_NAME } from './one-path-support.js'
import { nextSheet, SITE } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

async function sheetOf (fixture: WalletFixture, data: Uint8Array, to = REGISTRY) {
  fixture.auto.answer = 'reject'
  const tab = fixture.newTab(1)
  await fixture.call('ETH_0_1', 'signTransaction', [{ to, data }], { tab }).catch(() => undefined)
  return (await nextSheet(fixture)).spec
}

const rowOf = (spec: Awaited<ReturnType<typeof sheetOf>>, label: string) => spec.facts.rows.find((row) => row.label === label)

describe('the sheet of a call to a contract a name system declared', () => {
  it('draws the confirmed call under the Crypto\'s name, every row the request\'s own and none the browser\'s, and logs the Crypto\'s note', async () => {
    const { fixture } = await toldWorld({ holder: HELD_BY })
    const spec = await sheetOf(fixture, claimData('alice'))
    expect(spec.readBy).toEqual({ name: FIXTURE_CRYPTO_NAME, level: null, quoted: true })
    expect(spec.facts.headline).toBe('Register alice.demo')
    expect(rowOf(spec, 'Name')?.value).toBe('alice.demo')
    expect(rowOf(spec, 'Holder now')?.value).toBe(HELD_BY)
    expect(rowOf(spec, 'Described by')).toEqual({ label: 'Described by', value: `Demo names, checked by ${FIRST}`, payload: true })
    expect(spec.facts.rows.some((row) => row.shell === true && row.label === 'Described by')).toBe(false)
    expect(spec.facts.chips).toEqual([{ kind: 'caution', text: 'This name already belongs to another address', quoted: true }])
    expect(nameCallLines(fixture)).toEqual([`[sheet-words] ${FIXTURE_CRYPTO_NAME}: name call claim-name read, code proven, by demo`])
  })

  it('keeps the risk, the operation score and the presses it has with no integration installed', async () => {
    const read = await sheetOf((await toldWorld({ holder: HELD_BY })).fixture, claimData('alice'))
    const without = await toldWorld({ entries: [], providers: () => [confirming(FIRST, undefined)] })
    const plain = await sheetOf(without.fixture, claimData('alice'))
    expect(plain.facts.headline).toMatch(UNKNOWN)
    expect(read.facts.headline).toBe('Register alice.demo')
    expect(read.risk).toBe(plain.risk)
    expect(read.operationScore).toEqual(plain.operationScore)
    expect(needsTwoPresses(read)).toBe(needsTwoPresses(plain))
    expect(nameCallLines(without.fixture)).toEqual([])
  })

  it('keeps the declaration\'s headline when a provider also explains the function, with the provider\'s words in their own block', async () => {
    const { fixture } = await toldWorld({ holder: HELD_BY })
    fixture.explains.set(id(REGISTRY), [{ by: FIRST, functions: [{ selector: toFunctionSelector('claim(bytes32)'), signature: 'claim(bytes32)', params: ['name'], does: 'Takes {name}', movesValue: false, grantsPower: false }] }])
    const spec = await sheetOf(fixture, claimData('alice'))
    expect(spec.facts.headline).toBe('Register alice.demo')
    expect(spec.explained).toMatchObject({ by: FIRST, signature: 'claim(name)' })
  })
})

describe('what the wallet says of a declaration, which alone decides whether it is read', () => {
  const todays = async (over: ToldWorldOptions, to = REGISTRY) => {
    const world = await toldWorld(over)
    const spec = await sheetOf(world.fixture, claimData('alice'), to)
    expect(spec.facts.headline).toMatch(UNKNOWN)
    expect(spec.facts.rows.some((row) => row.label === 'Described by')).toBe(false)
    return { ...world, spec }
  }
  const notRead = (why: string): string[] => [`[sheet-words] ${FIXTURE_CRYPTO_NAME}: name call not read: ${why}`]

  it('does not read a call whose contract another integration answers for, none does, or whose integration is off or turned off by Orivon', async () => {
    expect(nameCallLines((await todays({ answerer: 'integration:https://other.example#names' })).fixture)).toEqual(notRead('answerer-elsewhere'))
    expect(nameCallLines((await todays({ answerer: undefined })).fixture)).toEqual(notRead('answerer-elsewhere'))
    const off = resolverEntries(describing(held)).map((entry) => ({ ...entry, state: 'off' as const }))
    expect(nameCallLines((await todays({ entries: off })).fixture)).toEqual(notRead('answerer-elsewhere'))
    expect(nameCallLines((await todays({ revoked: true })).fixture)).toEqual(notRead('answerer-elsewhere'))
  })

  it('asks who answers for the caller that asked', async () => {
    const { callers } = await todays({ providers: () => [] })
    expect(callers).toEqual([SITE])
  })

  it('hands over what each provider the person uses said: none confirms, one is silent, one is still asking', async () => {
    expect(nameCallLines((await todays({ providers: () => [] })).fixture)).toEqual(notRead('unconfirmed'))
    expect(nameCallLines((await todays({ providers: (hash) => [confirming(FIRST, hash), { name: SECOND, first: false, says: 'not-judged' }] })).fixture)).toEqual(notRead('some-silent'))
    expect(nameCallLines((await todays({ providers: (hash) => [confirming(FIRST, hash), { name: SECOND, first: false, says: 'asking' }] })).fixture)).toEqual(notRead('pending'))
  })

  it('names both providers that confirm a declaration', async () => {
    const { fixture } = await toldWorld({ providers: (hash) => [confirming(FIRST, hash), confirming(SECOND, hash, false)] })
    expect(rowOf(await sheetOf(fixture, claimData('alice')), 'Described by')?.value).toBe(`Demo names, checked by ${FIRST}, ${SECOND}`)
  })

  it('hands over no declaration for a contract the request does not name, and says nothing of it', async () => {
    const world = await todays({}, OTHER)
    expect(nameCallLines(world.fixture)).toEqual([])
    expect(world.callers).toEqual([])
  })
})
