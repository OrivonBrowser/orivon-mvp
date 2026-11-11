import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, parseAbi, toFunctionSelector } from 'viem'
import { describe, expect, it } from 'vitest'
import type { ScoreFunction } from '../../../trust/operation-functions.js'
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
const transaction = (to: string, data: Uint8Array): { to: string, data: Uint8Array } => ({ to, data })

async function sheetOf (fixture: WalletFixture, to: string, data: Uint8Array) {
  fixture.auto.answer = 'reject'
  const tab = fixture.newTab(1)
  await fixture.call('ETH_0_1', 'signTransaction', [transaction(to, data)], { tab }).catch(() => undefined)
  return (await nextSheet(fixture)).spec
}

describe('the sheet of a call to a contract no reader of the wallet\'s own claimed', () => {
  it('shows what the provider says the function does, with the values read from the data, and names the provider', async () => {
    const fixture = await walletFixture()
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
    expect(spec.risk).toBe('high')
    expect(fixture.said).toEqual(['[sheet-words] explained by Attila'])
  })

  it('shows the sheet it showed before when no provider explains the function', async () => {
    const fixture = await walletFixture()
    const spec = await sheetOf(fixture, CONTRACT, REGISTER_DATA)
    expect(spec.explained).toBeUndefined()
    expect(spec.facts.headline).toBe(`Contract call (unknown function ${REGISTER.selector})`)
    expect(spec.facts.rows.some((row) => row.label === 'Data')).toBe(true)
    expect(spec.facts.chips).toEqual([])
    expect(fixture.said).toEqual(['[sheet-words] not explained: none'])
  })

  it('shows no words and says why when the providers name different signatures for the function', async () => {
    const fixture = await walletFixture()
    fixture.explains.set(id(CONTRACT), [
      { by: 'Attila', functions: [REGISTER] },
      { by: 'Kann', functions: [{ ...REGISTER, signature: 'register(string,address,address,bytes31)' }] }
    ])
    const spec = await sheetOf(fixture, CONTRACT, REGISTER_DATA)
    expect(spec.explained).toBeUndefined()
    expect(spec.facts.headline).toBe(`Contract call (unknown function ${REGISTER.selector})`)
    expect(spec.facts.chips).toEqual([{ kind: 'caution', text: 'Your Web3 Score providers disagree on what this function is' }])
    expect(fixture.said).toEqual(['[sheet-words] not explained: disagree'])
  })

  it('shows no words and says why when the data does not fit the function the provider names', async () => {
    const fixture = await walletFixture()
    fixture.explains.set(id(CONTRACT), [{ by: 'Attila', functions: [REGISTER] }])
    const spec = await sheetOf(fixture, CONTRACT, REGISTER_DATA.subarray(0, REGISTER_DATA.length - 8))
    expect(spec.explained).toBeUndefined()
    expect(spec.facts.chips).toEqual([{ kind: 'caution', text: 'The data does not fit the function Attila names' }])
    expect(fixture.said).toHaveLength(1)
    expect(fixture.said[0]).toMatch(/^\[sheet-words\] not explained: no-fit \([a-z-]+\)$/)
  })

  it('leaves the risk and the operation score as they were', async () => {
    const fixture = await walletFixture()
    fixture.scores.set(id(CONTRACT), 3)
    fixture.explains.set(id(CONTRACT), [{ by: 'Attila', functions: [{ ...REGISTER, movesValue: false }] }])
    const spec = await sheetOf(fixture, CONTRACT, REGISTER_DATA)
    expect(spec.risk).toBe('high')
    expect(spec.operationScore).toEqual({ level: 3, provider: 'Attila' })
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
    const row = spec.facts.rows.find((each) => each.label === 'Spender')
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
