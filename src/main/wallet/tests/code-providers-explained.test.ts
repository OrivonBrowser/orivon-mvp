import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, parseAbi, toFunctionSelector } from 'viem'
import { describe, expect, it } from 'vitest'
import type { ScoreFunction } from '../../../trust/operation-functions.js'
import type { MixProvider } from '../../../trust/score-mix.js'
import { needsTwoPresses } from '../../shell/confirm-sheet/confirm-spec.js'
import { ETH_ADDRESS_0, nextSheet, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const CONTRACT = '0x7777777777777777777777777777777777777777'
const TOKEN = '0x2222222222222222222222222222222222222222'
const SPENDER = '0x3333333333333333333333333333333333333333'
const RESOLVER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const SIGNATURE = 'register(string,address,address,bytes32)'
const SECRET = `0x8c1f${'00'.repeat(28)}02de`
const id = (address: string): string => `caip10:eip155:1:${address}`
const word = (hex: string): string => hex.replace(/^0x/, '').padStart(64, '0')

const REGISTER_DATA = hexToBytes(encodeFunctionData({ abi: parseAbi([`function ${SIGNATURE}`]), args: ['qaregister', ETH_ADDRESS_0, RESOLVER, SECRET] } as never).slice(2))
const REGISTER: ScoreFunction = {
  selector: toFunctionSelector(SIGNATURE),
  signature: SIGNATURE,
  params: ['label', 'owner', 'resolver', 'secret'],
  does: 'Buy {label}.v1.example.eth for good for {owner}',
  note: 'Takes the price from the allowance you gave.',
  movesValue: true,
  grantsPower: false
}
const transaction = (to: string, data: Uint8Array, value?: string): { to: string, data: Uint8Array, value?: string } => ({ to, data, ...(value === undefined ? {} : { value }) })

async function sheetOf (fixture: WalletFixture, to: string, data: Uint8Array, value?: string) {
  fixture.auto.answer = 'reject'
  const tab = fixture.newTab(1)
  await fixture.call('ETH_0_1', 'signTransaction', [transaction(to, data, value)], { tab }).catch(() => undefined)
  return (await nextSheet(fixture)).spec
}

describe('the sheet of a call to a contract no reader of the wallet\'s own claimed', () => {
  it('shows what the provider says the function does, with the values read from the data, and names the provider', async () => {
    const fixture = await walletFixture()
    fixture.scores.set(id(CONTRACT), 3)
    fixture.explains.set(id(CONTRACT), [{ by: 'Attila', functions: [REGISTER] }])
    const spec = await sheetOf(fixture, CONTRACT, REGISTER_DATA)
    expect(spec.facts.headline).toBe('Contract call to 0x7777...7777')
    expect(spec.facts.rows.some((row) => row.label === 'Data')).toBe(false)
    expect(spec.explained).toMatchObject({
      by: 'Attila',
      signature: 'register(label, owner, resolver, secret)',
      params: [{ name: 'label', value: 'qaregister' }, { name: 'owner', value: '0x9858...da94 (you)' }, { name: 'resolver', value: '0x7099...79C8' }, { name: 'secret', value: '0x8c1f...02de' }],
      note: 'Takes the price from the allowance you gave.',
      movesValue: true,
      grantsPower: false
    })
    expect(fixture.said).toEqual(['[sheet-words] explained by Attila; risk medium by flag'])
  })

  it('says in the log that the words were found by the contract\'s code, and why a copy\'s code was not read', async () => {
    const found = await walletFixture()
    found.scores.set(id(CONTRACT), 3)
    found.explains.set(id(CONTRACT), [{ by: 'Attila', functions: [REGISTER] }])
    found.codes.set(id(CONTRACT), 'by-code')
    await sheetOf(found, CONTRACT, REGISTER_DATA)
    expect(found.said).toEqual(['[sheet-words] explained by Attila; risk medium by flag; by code'])
    const unread = await walletFixture()
    unread.codes.set(id(CONTRACT), 'not-proven')
    await sheetOf(unread, CONTRACT, REGISTER_DATA)
    expect(unread.said).toEqual(['[sheet-words] not explained: none; risk high by no-provider; no code id: not-proven'])
  })

  it('shows the sheet it showed before when no provider explains the function', async () => {
    const fixture = await walletFixture()
    const spec = await sheetOf(fixture, CONTRACT, REGISTER_DATA)
    expect(spec.explained).toBeUndefined()
    expect(spec.facts.headline).toBe(`Contract call (unknown function ${REGISTER.selector})`)
    expect(spec.facts.rows.some((row) => row.label === 'Data')).toBe(true)
    expect(spec.facts.chips).toEqual([])
    expect(spec.risk).toBe('high')
    expect(fixture.said).toEqual(['[sheet-words] not explained: none; risk high by no-provider'])
  })

  it('shows no words and says why when the providers name different signatures for the function', async () => {
    const fixture = await walletFixture()
    fixture.scores.set(id(CONTRACT), 3)
    fixture.explains.set(id(CONTRACT), [
      { by: 'Attila', functions: [REGISTER] },
      { by: 'Kann', functions: [{ ...REGISTER, signature: 'register(string,address,address,bytes31)' }] }
    ])
    const spec = await sheetOf(fixture, CONTRACT, REGISTER_DATA)
    expect(spec.explained).toBeUndefined()
    expect(spec.facts.headline).toBe(`Contract call (unknown function ${REGISTER.selector})`)
    expect(spec.facts.chips).toEqual([{ kind: 'caution', text: 'Your Web3 Score providers disagree on what this function is' }])
    expect(spec.risk).toBe('high')
    expect(fixture.said).toEqual(['[sheet-words] not explained: disagree; risk high by disagree'])
  })

  it('shows no words and says why when the data does not fit the function the provider names', async () => {
    const fixture = await walletFixture()
    fixture.explains.set(id(CONTRACT), [{ by: 'Attila', functions: [REGISTER] }])
    const spec = await sheetOf(fixture, CONTRACT, REGISTER_DATA.subarray(0, REGISTER_DATA.length - 8))
    expect(spec.explained).toBeUndefined()
    expect(spec.facts.chips).toEqual([{ kind: 'caution', text: 'The data does not fit the function Attila names' }])
    expect(fixture.said).toHaveLength(1)
    expect(spec.risk).toBe('high')
    expect(fixture.said[0]).toMatch(/^\[sheet-words\] not explained: no-fit \([a-z-]+\); risk high by [a-z-]+$/)
  })

  it('shows the operation score the providers gave, beside the risk', async () => {
    const fixture = await walletFixture()
    fixture.scores.set(id(CONTRACT), 3)
    fixture.explains.set(id(CONTRACT), [{ by: 'Attila', functions: [{ ...REGISTER, movesValue: false }] }])
    const spec = await sheetOf(fixture, CONTRACT, REGISTER_DATA)
    expect(spec.operationScore).toEqual({ level: 3, provider: 'Attila' })
  })
})

describe('the risk of the sheet of an explained call', () => {
  const PLAIN: ScoreFunction = { ...REGISTER, movesValue: false }
  const explainedAt = async (level: number | undefined, functions: readonly ScoreFunction[] = [PLAIN], value?: string) => {
    const fixture = await walletFixture()
    if (level !== undefined) fixture.scores.set(id(CONTRACT), level)
    fixture.explains.set(id(CONTRACT), [{ by: 'Attila', functions }])
    const spec = await sheetOf(fixture, CONTRACT, REGISTER_DATA, value)
    return { fixture, spec }
  }

  it('is Low, with one press, when the provider explains the function with no flag and its level is 3', async () => {
    const { fixture, spec } = await explainedAt(3)
    expect(spec.risk).toBe('low')
    expect(needsTwoPresses(spec)).toBe(false)
    expect(fixture.said).toEqual(['[sheet-words] explained by Attila; risk low by agreed'])
  })

  it('is Medium, with one press, when the provider says the call moves value or grants power', async () => {
    for (const flagged of [{ ...PLAIN, movesValue: true }, { ...PLAIN, grantsPower: true }]) {
      const { fixture, spec } = await explainedAt(3, [flagged])
      expect(spec.risk).toBe('medium')
      expect(needsTwoPresses(spec)).toBe(false)
      expect(fixture.said).toEqual(['[sheet-words] explained by Attila; risk medium by flag'])
    }
  })

  it('is Medium when the transaction sends coin, although the provider flags nothing', async () => {
    const { fixture, spec } = await explainedAt(3, [PLAIN], '0xde0b6b3a7640000')
    expect(spec.risk).toBe('medium')
    expect(fixture.said).toEqual(['[sheet-words] explained by Attila; risk medium by flag'])
  })

  it('is Medium at level 2, and when the entry holds a key this client does not know', async () => {
    const low = await explainedAt(2)
    expect(low.spec.risk).toBe('medium')
    expect(low.fixture.said).toEqual(['[sheet-words] explained by Attila; risk medium by level-2'])
    const unknown = await explainedAt(3, [{ ...PLAIN, unknownKey: true }])
    expect(unknown.spec.risk).toBe('medium')
    expect(unknown.fixture.said).toEqual(['[sheet-words] explained by Attila; risk medium by unknown-key'])
  })

  it('is High, with two presses, at level 1 and where the contract has no level', async () => {
    const one = await explainedAt(1)
    expect(one.spec.risk).toBe('high')
    expect(needsTwoPresses(one.spec)).toBe(true)
    expect(one.fixture.said).toEqual(['[sheet-words] explained by Attila; risk high by level-low'])
    const none = await explainedAt(undefined)
    expect(none.spec.risk).toBe('high')
    expect(none.fixture.said).toEqual(['[sheet-words] explained by Attila; risk high by not-judged'])
  })

  it('is High when another provider was asked and has not answered, could not be reached, has no score, or does not explain the function', async () => {
    const attila = { name: 'Attila', first: true, says: { level: 3 } }
    const cases: Array<[MixProvider['says'], string]> = [['asking', 'pending'], ['no-answer', 'unreachable'], ['not-judged', 'not-judged'], [{ level: 3 }, 'some-silent']]
    for (const [answer, row] of cases) {
      const fixture = await walletFixture()
      fixture.scores.set(id(CONTRACT), 3)
      fixture.explains.set(id(CONTRACT), [{ by: 'Attila', functions: [PLAIN] }])
      fixture.voices.set(id(CONTRACT), [attila, { name: 'Kann', first: false, says: answer }])
      const spec = await sheetOf(fixture, CONTRACT, REGISTER_DATA)
      expect(spec.risk).toBe('high')
      expect(needsTwoPresses(spec)).toBe(true)
      expect(fixture.said).toEqual([`[sheet-words] explained by Attila; risk high by ${row}`])
    }
  })

  it('is Low when both providers that were asked judged the contract and explain the function the same way', async () => {
    const fixture = await walletFixture()
    fixture.scores.set(id(CONTRACT), 3)
    fixture.explains.set(id(CONTRACT), [{ by: 'Attila', functions: [PLAIN] }, { by: 'Kann', functions: [{ ...PLAIN, does: 'Buys a name' }] }])
    const spec = await sheetOf(fixture, CONTRACT, REGISTER_DATA)
    expect(spec.risk).toBe('low')
    expect(fixture.said).toEqual(['[sheet-words] explained by Attila; risk low by agreed'])
  })

  it('stays High for a call nobody explains, and for one the data does not fit', async () => {
    const fixture = await walletFixture()
    fixture.scores.set(id(CONTRACT), 5)
    expect((await sheetOf(fixture, CONTRACT, REGISTER_DATA)).risk).toBe('high')
    const short = await walletFixture()
    short.scores.set(id(CONTRACT), 5)
    short.explains.set(id(CONTRACT), [{ by: 'Attila', functions: [PLAIN] }])
    expect((await sheetOf(short, CONTRACT, REGISTER_DATA.subarray(0, REGISTER_DATA.length - 8))).risk).toBe('high')
  })
})

describe('the sheet of a request a reader of the wallet\'s own claimed', () => {
  const explainsApprove: ScoreFunction = { selector: '0x095ea7b3', signature: 'approve(address,uint256)', params: ['spender', 'amount'], does: 'Lets {spender} spend your tokens', movesValue: false, grantsPower: false }

  it('never shows a provider\'s words, whatever it says of the function', async () => {
    const fixture = await walletFixture()
    fixture.explains.set(id(TOKEN), [{ by: 'Attila', functions: [explainsApprove] }])
    fixture.explains.set(id(SPENDER), [{ by: 'Attila', functions: [explainsApprove] }])
    const spec = await sheetOf(fixture, TOKEN, hexToBytes(`095ea7b3${word(SPENDER)}${word('3e8')}`))
    expect(spec.explained).toBeUndefined()
    expect(spec.facts.headline).toMatch(/spend/i)
    expect(spec.facts.chips).toEqual([expect.objectContaining({ kind: 'caution' })])
    expect(fixture.said).toEqual([])
  })

  it('keeps the risk its own reading sets, whatever the providers say of the function and of both addresses', async () => {
    const fixture = await walletFixture()
    fixture.scores.set(id(TOKEN), 5)
    fixture.scores.set(id(SPENDER), 5)
    fixture.explains.set(id(TOKEN), [{ by: 'Attila', functions: [explainsApprove] }])
    fixture.explains.set(id(SPENDER), [{ by: 'Attila', functions: [explainsApprove] }])
    const approval = await sheetOf(fixture, TOKEN, hexToBytes(`095ea7b3${word(SPENDER)}${word('3e8')}`))
    expect(approval.risk).toBe('high')
    expect(needsTwoPresses(approval)).toBe(true)
    expect(fixture.said).toEqual([])
    const open = await walletFixture()
    open.scores.set(id(TOKEN), 5)
    open.scores.set(id(SPENDER), 5)
    open.explains.set(id(TOKEN), [{ by: 'Attila', functions: [explainsApprove] }])
    expect((await sheetOf(open, TOKEN, hexToBytes(`095ea7b3${word(SPENDER)}${'ff'.repeat(32)}`))).risk).toBe('severe')
  })

  it('never shows a provider\'s words for a token transfer', async () => {
    const fixture = await walletFixture()
    const transfer: ScoreFunction = { selector: '0xa9059cbb', signature: 'transfer(address,uint256)', params: ['to', 'amount'], does: 'Sends {amount}', movesValue: true, grantsPower: false }
    fixture.explains.set(id(TOKEN), [{ by: 'Attila', functions: [transfer] }])
    const spec = await sheetOf(fixture, TOKEN, hexToBytes(`a9059cbb${word(SPENDER)}${word('3e8')}`))
    expect(spec.explained).toBeUndefined()
    expect(fixture.said).toEqual([])
  })

  it('names the spender of an approval by what the provider that judged it calls it', async () => {
    const fixture = await walletFixture()
    fixture.named.set(id(SPENDER), { name: 'A fixture registrar', by: 'Attila' })
    const spec = await sheetOf(fixture, TOKEN, hexToBytes(`095ea7b3${word(SPENDER)}${word('3e8')}`))
    const row = spec.facts.rows.find((each) => each.label === 'Spender' && each.shell === true)
    expect(row?.value).toMatch(/^0x3333333333333333333333333333333333333333, A fixture registrar per Attila$/)
  })

  it('adds nothing to the spender when no provider judged it', async () => {
    const fixture = await walletFixture()
    const spec = await sheetOf(fixture, TOKEN, hexToBytes(`095ea7b3${word(SPENDER)}${word('3e8')}`))
    expect(spec.facts.rows.find((each) => each.label === 'Spender')?.value).toBe(SPENDER)
  })

  it('shows no words for a message', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'reject'
    const tab = fixture.newTab(1)
    await fixture.call('ETH_0_1', 'signMessage', [new TextEncoder().encode('hello')], { tab, caller: SITE }).catch(() => undefined)
    expect((await nextSheet(fixture)).spec.explained).toBeUndefined()
    expect(fixture.said).toEqual([])
  })
})
