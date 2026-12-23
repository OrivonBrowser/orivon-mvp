// Several transactions confirmed once, as the Crypto says them: what `prepare` turns a series and a plan into, and the reading `readMany` gives of their unsigned bytes. The cases
// of the totals of a series, the words of its conditions and the facts of a storage plan are those of the readers they were read with, run on the Crypto.
import { hexToBytes } from '@noble/hashes/utils.js'
import { secp256k1 } from '@noble/curves/secp256k1'
import { parseTransaction, serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import { encodeUpload } from '../../../ethfs/integration/library/encoding.js'
import { planFolder } from '../../../ethfs/integration/library/folder.js'
import { planWrite } from '../../../ethfs/integration/library/write.js'
import type { PlannedTransaction } from '../../../ethfs/integration/library/write.js'
import { FakeChain } from '../../../ethfs/integration/library/tests/chain.test-helpers.js'
import { conformanceKey } from '../../../../wallet/eth/conformance.js'
import { ethAddressFromKey } from '../../../../wallet/eth/eth-code.js'
import { nativeAmount, nativeFee } from '../../../../wallet/eth/eth-known.js'
import { decodePlain, encodePlain } from '../../../../wallet/plain-wire.js'
import type { PlainValue } from '../../../../wallet/crypto.js'
import { ethPayload } from '../../../../wallet/sign-payloads/eth.js'
import { PATH, SCHEME, rulesOver } from './read-support.js'
import type { Reply } from './read-support.js'

const PUBLIC = secp256k1.getPublicKey(conformanceKey(), true)
const FROM = ethAddressFromKey(PUBLIC) as string
const KEYS = [{ scheme: SCHEME, path: PATH, publicKey: PUBLIC }]
const SOURCE = { path: PATH, scheme: SCHEME, address: FROM }
const TO = '0x7777777777777777777777777777777777777777'
const CAP = 3_000_000_000n

function payload (nonce: number, extra: Partial<TransactionSerializable> = {}): Uint8Array {
  const body = { type: 'eip1559', chainId: 1, nonce, to: TO, gas: 100_000n, maxFeePerGas: CAP, maxPriorityFeePerGas: 1_000_000_000n, value: 0n, ...extra } as TransactionSerializable
  return ethPayload('eth-transaction', hexToBytes(serializeTransaction(body).slice(2)))
}
const planned = (tx: Pick<PlannedTransaction, 'to' | 'data' | 'gas'>, nonce: number, extra: Partial<TransactionSerializable> = {}): Uint8Array =>
  payload(nonce, { to: tx.to as `0x${string}`, data: `0x${Buffer.from(tx.data).toString('hex')}`, gas: BigInt(tx.gas), maxFeePerGas: 30_000_000_000n, ...extra } as Partial<TransactionSerializable>)

async function planOf (filename: string, text: string): Promise<PlannedTransaction[]> {
  const upload = encodeUpload(new TextEncoder().encode(text), filename, { type: 'text/plain' })
  return [...(await planWrite(new FakeChain().reader(), { chainId: 1, filename, content: upload.content, metadata: upload.metadata })).transactions]
}

const requests = (payloads: readonly Uint8Array[]): unknown[] => payloads.map((each) => ({ scheme: SCHEME, path: PATH, payloadType: 'eth-transaction', payload: each }))
const RICH = `0x${(10n ** 30n).toString(16)}`
const read = (balance: unknown = RICH) => rulesOver((fn) => { if (fn === 'getBalance') { if (balance === null) throw new Error('down'); return balance } throw new Error(fn) })
const readAll = async (payloads: readonly Uint8Array[], about: unknown = {}, balance: unknown = RICH): Promise<Reply> => await read(balance)('readMany', 'ETH_0_1', requests(payloads), KEYS, about, null)
const rowsOf = (reply: Reply): Record<string, string> => Object.fromEntries((reply.facts?.rows ?? []).map((row) => [row.label, row.value]))
const series = { checks: 'series' }

describe('what readMany says of the network', () => {
  it('names it and the coin its fees are in, and names no coin for a network it does not know', async () => {
    expect((await readAll([payload(0)]))['network']).toEqual({ title: 'Ethereum', coin: 'ETH' })
    expect((await readAll([payload(0, { chainId: 56 })]))['network']).toEqual({ title: 'BNB Smart Chain', coin: 'BNB' })
    expect((await readAll([payload(0, { chainId: 999 })]))['network']).toEqual({ title: 'network 999' })
  })
})

describe('the totals of a series', () => {
  it('sums the gas, the fee at each cap and the amounts, and says the most the series can cost', async () => {
    const reply = await readAll([payload(4), payload(5, { value: 10n ** 17n, gas: 21_000n })], series)
    expect(reply.facts?.headline).toBe('Send 2 transactions in a row')
    expect(rowsOf(reply)).toMatchObject({
      Network: 'Ethereum (1)',
      From: FROM,
      Steps: '2',
      Gas: 'up to 121,000 in all',
      Amount: nativeAmount(1, 10n ** 17n),
      Fee: `up to ${nativeFee(1, 121_000n * CAP)} in all`,
      'Most it can cost': nativeFee(1, 121_000n * CAP + 10n ** 17n),
      Nonces: '4 to 5'
    })
  })

  it('names a single nonce, and leaves out an amount of nothing', async () => {
    const reply = await readAll([payload(9)], series)
    expect(reply.facts?.headline).toBe('Send 1 transaction')
    expect(rowsOf(reply)['Nonces']).toBe('9')
    expect(rowsOf(reply)['Amount']).toBeUndefined()
  })

  it('says a rollup charges for data on top of the fee, which the most it can cost leaves out', async () => {
    const rows = rowsOf(await readAll([payload(0, { chainId: 10 })], series))
    expect(rows['Data fee']).toMatch(/^Extra: this network charges for the data/)
    expect(rows['Fee']).toMatch(/ in all for gas$/)
  })

  it('cautions when the balance may not cover every step, and when it cannot be read, and says nothing when it does', async () => {
    const chips = async (balance: unknown): Promise<unknown> => (await readAll([payload(0, { value: 10n ** 18n })], series, balance)).facts?.chips
    expect(await chips('0x1')).toEqual([{ kind: 'caution', text: 'Your balance may not cover every step' }])
    expect(await chips(RICH)).toEqual([])
    const unread = await readAll([payload(0)], series, null)
    expect(unread.facts?.chips[0]?.text).toMatch(/^Your balance could not be read/)
    expect(unread.facts?.rows).toContainEqual({ label: 'Warning', value: 'Your balance could not be read, so the sheet cannot say whether it covers every step' })
  })

  it('reads nothing of transactions on two chains, nonces that do not follow one another, bytes that are not a transaction, or another payload type', async () => {
    for (const payloads of [[payload(0), payload(1, { chainId: 10 })], [payload(0), payload(2)], [payload(0), Uint8Array.of(2, 1, 2, 3)], []]) {
      expect((await readAll(payloads)).ok).toBe(false)
    }
    const message = [{ scheme: SCHEME, path: PATH, payloadType: 'eth-personal-message', payload: ethPayload('eth-personal-message', new TextEncoder().encode('hi')) }]
    expect((await read()('readMany', 'ETH_0_1', message, KEYS, {}, null)).ok).toBe(false)
    expect((await read()('readMany', 'ETH_0_1', requests([payload(0)]), [], {}, null)).ok).toBe(false)
  })

  it('reads in chunks, each answer of everything so far, and refuses a chunk that does not follow', async () => {
    const call = read()
    const first = await call('readMany', 'ETH_0_1', requests([payload(0), payload(1)]), KEYS, series, null)
    const second = await call('readMany', 'ETH_0_1', requests([payload(2)]), KEYS, series, first.soFar)
    expect(second.facts?.headline).toBe('Send 3 transactions in a row')
    expect(rowsOf(second)['Nonces']).toBe('0 to 2')
    expect((await call('readMany', 'ETH_0_1', requests([payload(5)]), KEYS, series, first.soFar)).ok).toBe(false)
    expect((await call('readMany', 'ETH_0_1', requests([payload(2)]), KEYS, series, 'not text')).ok).toBe(false)
  })

  it('takes the worst risk of the steps, and names whom to rate only when every step names somebody and there are four at most', async () => {
    const unlimited = payload(1, { data: `0x095ea7b3${'11'.repeat(20).padStart(64, '0')}${'f'.repeat(64)}`, to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' })
    const mixed = await readAll([payload(0, { data: '0x12345678' }), unlimited], series)
    expect(mixed.risk).toBe(10)
    expect(mixed.subjects?.map((each) => each.id)).toEqual([`caip10:eip155:1:${TO}`, `caip10:eip155:1:0x${'11'.repeat(20)}`])
    expect((await readAll([payload(0, { data: '0x12345678' }), payload(1, { to: `0x${'22'.repeat(20)}` })], series)).subjects).toBeUndefined()
    const five = await readAll([0, 1, 2, 3, 4].map((at) => payload(at, { to: `0x${String(at + 1).repeat(40)}`, data: '0x12345678' })), series)
    expect(five.subjects).toBeUndefined()
  })
})

describe('the words of a condition', () => {
  const word = (hex: string): Uint8Array => hexToBytes(hex.padStart(64, '0'))
  const call = (selector: string): Uint8Array => hexToBytes(`${selector}${'00'.repeat(32)}`)
  const words = async (selector: string, result: Uint8Array): Promise<string | undefined> => {
    const checks = encodePlain({ conditions: [{ to: TO, data: call(selector), result }], pointer: null }, 262_144) as string
    const reply = await read()('read', 'ETH_0_1', requests([payload(0)])[0], KEYS, { checks }, null)
    return (reply as { readonly conditions?: readonly string[] }).conditions?.[0]
  }

  it('names a known read, the contract in short, and the signer\'s own address as yours', async () => {
    expect(await words('6352211e', word(FROM.slice(2)))).toBe(`Sent only if ownerOf(uint256) on 0x7777...7777 still answers your address, ${FROM.slice(0, 6)}...${FROM.slice(-4)}`)
  })

  it('reads a word with an empty high half as a number, another twenty bytes as an address, and longer answers as bytes', async () => {
    expect(await words('70a08231', word((1_000_000_000).toString(16)))).toBe('Sent only if balanceOf(address) on 0x7777...7777 still answers 1,000,000,000')
    expect(await words('6352211e', word('11'.repeat(20)))).toBe('Sent only if ownerOf(uint256) on 0x7777...7777 still answers the address 0x1111...1111')
    expect(await words('70a08231', hexToBytes('00'.repeat(96)))).toBe('Sent only if balanceOf(address) on 0x7777...7777 still answers 0x0000...0000 (96 bytes)')
    expect(await words('12345678', new Uint8Array())).toBe('Sent only if the call 0x12345678 on 0x7777...7777 still answers nothing')
  })
})

describe('the facts of a storage plan', () => {
  async function folder (): Promise<{ payloads: Uint8Array[], steps: PlannedTransaction[] }> {
    const files = [
      { path: 'index.html', ...encodeUpload(new TextEncoder().encode('<h1>hi</h1>'), 'index.html', { type: 'text/html' }) },
      { path: 'a.txt', ...encodeUpload(new TextEncoder().encode('a'), 'a.txt') }
    ].map((each) => ({ path: each.path, content: each.content, metadata: each.metadata }))
    const steps = [...(await planFolder(new FakeChain().reader(), { chainId: 1, prefix: 'site', files })).transactions]
    return { steps, payloads: steps.map((tx, at) => planned(tx, 10 + at)) }
  }

  it('reads one headline, the files, the transactions, the total gas and fee, and the nonces they use', async () => {
    const { payloads, steps } = await folder()
    const reply = await readAll(payloads)
    expect(reply.facts?.headline).toBe(`Store 3 files on EthFS with ${String(steps.length)} transactions`)
    const rows = rowsOf(reply)
    expect(rows['Network']).toContain('Ethereum')
    expect(rows['From']).toBe(FROM)
    expect(rows['Files']).toContain('"site/a.txt"')
    expect(rows['Files']).toContain('"site/index.html"')
    expect(rows['Transactions']).toBe(`${String(steps.length)} (${String(steps.length - 3)} data, 3 files)`)
    const gas = steps.reduce((sum, tx) => sum + tx.gas, 0)
    expect(rows['Gas']).toBe(`up to ${gas.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')} in all`)
    expect(rows['Nonces']).toBe(`10 to ${String(10 + steps.length - 1)}`)
    expect(rows['Fee']).toContain('in all')
    expect(rows['Kept']).toContain('cannot be removed')
    expect(rows['Sent']).toContain('By your browser')
    expect(reply.facts?.chips).toEqual([])
  })

  it('reads the same in two chunks as in one', async () => {
    const { payloads } = await folder()
    const call = read()
    const first = await call('readMany', 'ETH_0_1', requests(payloads.slice(0, 2)), KEYS, {}, null)
    const rest = await call('readMany', 'ETH_0_1', requests(payloads.slice(2)), KEYS, {}, first.soFar)
    expect(rest.facts).toEqual((await readAll(payloads)).facts)
  })

  it('says on a rollup that the fee is of the gas alone and that the data fee comes on top', async () => {
    const { steps } = await folder()
    const rows = async (chainId: number): Promise<Record<string, string>> => rowsOf(await readAll(steps.map((tx, at) => planned(tx, at, { chainId }))))
    expect((await rows(1))['Data fee']).toBeUndefined()
    expect((await rows(10))['Fee']).toMatch(/ in all for gas$/)
    expect((await rows(10))['Data fee']).toContain('on top of the fee above')
    expect((await rows(11155111))['Data fee']).toBeUndefined()
  })

  it('shows only the first names of many files, under the folder they share', async () => {
    const files = Array.from({ length: 6 }, (_, i) => {
      const upload = encodeUpload(new TextEncoder().encode(`file ${String(i)}`), `f${String(i)}.txt`)
      return { path: `f${String(i)}.txt`, content: upload.content, metadata: upload.metadata }
    })
    const steps = (await planFolder(new FakeChain().reader(), { chainId: 1, prefix: 'p', files })).transactions
    const rows = rowsOf(await readAll(steps.map((tx, at) => planned(tx, at))))
    expect(rows['Files']).toMatch(/and \d+ more$/)
    expect(rows['All under']).toBe('"p/"')
  })

  it('refuses a plan whose nonces skip, repeat or fall, or whose chains differ, and calls a fee of a tenth of the coin out', async () => {
    const { steps } = await folder()
    const at = (nonces: number[]): Uint8Array[] => steps.map((tx, i) => planned(tx, nonces[i] ?? 0))
    const run = Array.from({ length: steps.length }, (_, i) => i + 5)
    expect((await readAll(at(run))).ok).toBe(true)
    for (const bad of [run.map((n, i) => i === 2 ? n + 1 : n), run.map((n, i) => i === 2 ? n - 1 : n), [...run].reverse()]) expect((await readAll(at(bad))).ok).toBe(false)
    expect((await readAll(steps.map((tx, i) => planned(tx, run[i]!, i === 1 ? { chainId: 11155111 } : {})))).ok).toBe(false)
    const [chunk, file] = await planOf('a', 'hello')
    const dear = await readAll([planned(chunk!, 0, { maxFeePerGas: 10n ** 12n }), planned(file!, 1, { maxFeePerGas: 10n ** 12n })])
    expect(dear.facts?.chips.map((chip) => chip.text)).toContain('The network fee is very high')
  })

  it('reads a mixed batch by what it is, a number of transactions and not EthFS files', async () => {
    const [chunk] = await planOf('a', 'hello')
    const reply = await readAll([planned(chunk!, 0), payload(1, { data: '0x01020304' })])
    expect(reply.facts?.headline).toBe('Send 2 transactions in a row')
    expect(rowsOf(reply)['Kept']).toBeUndefined()
  })
})

const operationText = (name: string, ...args: PlainValue[]): string => encodePlain({ name, args }, 262_144) as string
const chain = (extra: Record<string, unknown> = {}) => (fn: string): unknown => {
  if (fn === 'chainId') return 1
  if (fn === 'getBlock') return { gasLimit: 30_000_000 }
  if (Object.hasOwn(extra, fn)) return extra[fn]
  throw new Error(`unexpected read ${fn}`)
}
const prepare = async (name: string, argument: PlainValue, net = chain(), about: unknown = { origin: 'https://app.example' }): Promise<Reply> =>
  await rulesOver(net)('prepare', 'ETH_0_1', operationText(name, argument), SOURCE, null, about)
const steps = (reply: Reply): Array<Record<string, unknown>> => (reply.many ?? []).map((each) => decodePlain(each, 262_144) as Record<string, unknown>)

describe('what prepare says of a series', () => {
  const ask = { chainId: 1, title: 'Swap and stake', steps: [{ to: TO, data: hexToBytes('12345678'), gas: 100_000, label: 'first', checks: [] }, { to: TO, value: '0x1' }] }

  it('is one transaction for each step, built from the fields the site gave, with no nonce, fee or sender', async () => {
    const reply = await prepare('sendSeries', ask, chain({ estimateGas: 50_000 }))
    expect(reply).toMatchObject({ ok: true, kind: 'many', asks: 'send 2 transactions, one after another' })
    expect(steps(reply)).toEqual([
      { name: 'signTransaction', args: [{ to: TO, gas: 100_000, chainId: 1, data: hexToBytes('12345678') }], label: 'first', title: 'Swap and stake' },
      { name: 'signTransaction', args: [{ to: TO, gas: 75_000, chainId: 1, value: '0x1' }], estimated: true }
    ])
    expect(reply.checks).toHaveLength(2)
  })

  it('prepares each step as the transaction the site asked for, at the number the browser placed it at', async () => {
    const reply = await prepare('sendSeries', ask, chain({ estimateGas: 50_000 }))
    const net = chain({ gasPrice: '0x3b9aca00', maxPriorityFeePerGas: '0x1', feeHistory: null })
    const built: unknown[] = []
    for (const [at, text] of (reply.many ?? []).entries()) {
      const step = await rulesOver(net)('prepare', 'ETH_0_1', text, SOURCE, null, { place: 7 + at })
      const { to, data, value, gas, chainId, nonce } = parseTransaction(`0x${Buffer.from((step.request?.payload as Uint8Array).subarray(1)).toString('hex')}`)
      built.push({ to, data, value: value ?? 0n, gas, chainId, nonce })
    }
    expect(built).toEqual([
      { to: TO, data: '0x12345678', value: 0n, gas: 100_000n, chainId: 1, nonce: 7 },
      { to: TO, data: undefined, value: 1n, gas: 75_000n, chainId: 1, nonce: 8 }
    ])
  })

  it.each([
    ['a nonce', { ...ask, steps: [{ to: TO, nonce: 3 }] }],
    ['a sender', { ...ask, steps: [{ to: TO, from: FROM }] }],
    ['a fee', { ...ask, steps: [{ to: TO, maxFeePerGas: '0x1' }] }],
    ['no step', { chainId: 1, steps: [] }],
    ['nine steps', { chainId: 1, steps: Array.from({ length: 9 }, () => ({ to: TO })) }],
    ['another network', { ...ask, chainId: 10 }],
    ['five conditions on a step', { chainId: 1, steps: [{ to: TO, gas: 21_000, checks: Array.from({ length: 5 }, () => ({ to: TO, data: new Uint8Array(4), result: new Uint8Array() })) }] }],
    ['a condition with no selector', { chainId: 1, steps: [{ to: TO, gas: 21_000, checks: [{ to: TO, data: new Uint8Array(3), result: new Uint8Array() }] }] }]
  ])('refuses %s', async (_name, argument) => {
    expect(await prepare('sendSeries', argument as unknown as PlainValue, chain({ estimateGas: 50_000 }))).toMatchObject({ ok: false, reason: 'bad-arguments' })
  })

  it('refuses a step with no gas limit the node cannot estimate, saying which', async () => {
    expect(await prepare('sendSeries', ask, chain({}))).toMatchObject({ ok: false, reason: 'bad-arguments', words: 'step 2 has no gas limit and the node could not estimate one' })
  })

  it('refuses the browser\'s own payments, for a series, a plan and their records', async () => {
    for (const name of ['sendSeries', 'sendPlan', 'seriesStatus', 'planCancel']) {
      expect(await prepare(name, name.startsWith('send') ? ask : 'abc', chain(), { internal: true })).toMatchObject({ ok: false, reason: 'unsupported-operation' })
    }
  })

  it('is not answered to a caller that hands no account of itself', async () => {
    expect(await rulesOver(chain())('prepare', 'ETH_0_1', operationText('sendSeries', ask), SOURCE, null, null)).toMatchObject({ ok: false, reason: 'unsupported-operation' })
  })
})

describe('what prepare says of a storage plan', () => {
  const planArgument = async (extra: Array<{ to: string, data: Uint8Array, gas: number }> = [], chainId = 1): Promise<PlainValue> => {
    const txs = await planOf('site/a.txt', 'hello')
    return { chainId, steps: [...txs.map((tx) => ({ to: tx.to, data: tx.data, gas: tx.gas })), ...extra] }
  }

  it('is one transaction for each step, with the data contract each creates', async () => {
    const reply = await prepare('sendPlan', await planArgument())
    const [chunk] = await planOf('site/a.txt', 'hello')
    expect(reply).toMatchObject({ ok: true, kind: 'many', asks: 'store 1 file on Ethereum (EthFS)' })
    expect(reply.many).toHaveLength(2)
    expect((reply.checks ?? []).map((each) => (decodePlain(each, 262_144) as { pointer: string | null }).pointer)).toEqual([chunk!.pointer.toLowerCase(), null])
  })

  it('is refused before anything is asked when it is not storage alone', async () => {
    const other = { to: '0x1111111111111111111111111111111111111111', data: new Uint8Array([1, 2, 3, 4]), gas: 50_000 }
    expect(await prepare('sendPlan', await planArgument([other]))).toMatchObject({ ok: false, reason: 'bad-arguments', words: 'the plan is not storage alone' })
    expect(await prepare('sendPlan', { chainId: 1, steps: [{ ...other, value: '0x1' }] })).toMatchObject({ ok: false, reason: 'bad-arguments' })
    expect(await prepare('sendPlan', await planArgument([], 10), (fn) => fn === 'chainId' ? 1 : undefined)).toMatchObject({ ok: false, words: 'the plan is for another network than the browser uses' })
  })
})

describe('what prepare says of the other calls', () => {
  it('answers the address the site was given and the chain, with no key', async () => {
    const answer = async (name: string): Promise<unknown> => { const reply = await rulesOver(chain())('prepare', 'ETH_0_1', operationText(name), SOURCE, null, {}); expect(reply.kind).toBe('answer'); return decodePlain(reply.value, 262_144) }
    expect(await answer('getAddresses')).toEqual([FROM])
    expect(await answer('chainId')).toBe(1)
  })

  it('names the record the browser keeps for the caller, and answers an id it could not keep', async () => {
    expect(await prepare('seriesStatus', 'abc')).toMatchObject({ ok: true, kind: 'record', record: { do: 'status', id: 'abc' } })
    expect(await prepare('planCancel', 'abc')).toMatchObject({ kind: 'record', record: { do: 'cancel', id: 'abc' } })
    const none = await prepare('seriesCancel', 'x'.repeat(129))
    expect([none.kind, decodePlain(none.value, 262_144)]).toEqual(['answer', false])
  })

  it('says what a signature asks, and asks for the key of a transaction so several can be read from one address', async () => {
    const message = await prepare('signMessage', hexToBytes('6869'))
    expect(message).toMatchObject({ ok: true, asks: 'sign a message' })
    expect(message.keys).toBeUndefined()
    const transaction = await rulesOver(chain({ getTransactionCount: 1, estimateGas: 21_000, gasPrice: '0x1', getBlock: {} }))('prepare', 'ETH_0_1', operationText('signTransaction', { to: TO }), SOURCE, null, {})
    expect(transaction).toMatchObject({ ok: true, asks: 'sign a transaction', keys: [{ scheme: SCHEME, path: PATH }] })
    expect(await prepare('unknownCall', 'x')).toMatchObject({ ok: false, reason: 'unsupported-operation' })
  })

  it('answers a caller that hands no account of itself the request and its carry alone', async () => {
    const reply = await rulesOver(chain())('prepare', 'ETH_0_1', operationText('signMessage', hexToBytes('6869')), SOURCE, null, null)
    expect(Object.keys(reply).sort()).toEqual(['carry', 'ok', 'request'])
  })
})

describe('what read says beyond the facts', () => {
  it('hands the request to what the browser was told, when it is told something, and says it wants to hear of an unclaimed call', async () => {
    const request = requests([payload(0, { data: '0x12345678' })])[0]
    const rules = rulesOver(undefined, (job) => ({ ...job.reading, names: ['told'] }))
    expect(await rules('read', 'ETH_0_1', request, [], {}, null)).toMatchObject({ more: true })
    const told = await rules('read', 'ETH_0_1', request, [], {}, { providers: [], declared: [] })
    expect(told.more).toBeUndefined()
    expect((told as Reply & { names?: string[] }).names).toEqual(['told'])
  })
})
