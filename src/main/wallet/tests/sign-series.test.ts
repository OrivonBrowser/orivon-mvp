import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { parseTransaction, serializeTransaction } from 'viem'
import { mnemonicToAccount, privateKeyToAccount } from 'viem/accounts'
import type { TransactionSerializableEIP1559 } from 'viem'
import { describe, expect, it, vi } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { nativeFee } from '../../../wallet/eth/eth-known.js'
import type { CryptoProvider, FinishResult, PrepareResult } from '../../../wallet/crypto.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import type { ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { cleanConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import type { SeriesBody } from '../../shell/confirm-sheet/series-body.js'
import { call, callWithoutGas, CONTRACT, DEPOSIT_SELECTOR, explainDeposits, id, nodeAnswers, OTHER_CONTRACT, PAYEE_TWO, recordingDoor, rowOf, sendSeries, seriesOf, transfer } from './series-support.js'
import { codeOf, ETH_ADDRESS_0, SITE, walletFixture } from './wallet-fixture.js'
import type { FixtureOptions, WalletFixture } from './wallet-fixture.js'

type Cryptos = NonNullable<FixtureOptions['cryptos']>
import { PHRASE_A } from './phrases.js'

/** A key shaped like an internal principal that no list holds: the router's internal door refuses it before any provider is asked, so the wallet is never reached. */
const UNLISTED_INTERNAL = 'internal:unlisted'

const bodyOf = (spec: ConfirmSpec): SeriesBody => {
  if (spec.body.kind !== 'series') throw new Error(`a ${spec.body.kind} body`)
  return spec.body
}

/** The sheet the person is shown for a series, which the person rejects. */
async function sheetOf (fixture: WalletFixture, series: unknown): Promise<ConfirmSpec> {
  fixture.auto.answer = 'reject'
  await sendSeries(fixture, series).catch(() => undefined)
  const spec = fixture.sheets[0]?.spec
  if (spec === undefined) throw new Error('no sheet opened')
  return spec
}

describe('the one sheet of a series', () => {
  it('asks once, on the tab of the site, for every step: the totals, the most it can cost, the nonces, and each step apart', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(1)
    nodeAnswers(fixture, { getTransactionCount: 7 })
    const progress = await sendSeries(fixture, seriesOf([transfer(), call({ label: 'Deposit the funds' })], { title: 'Open a position' }), tab)
    expect(progress.state).toBe('sending')
    expect(fixture.sheets).toHaveLength(1)
    const sheet = fixture.sheets[0]
    expect(sheet?.contents).toBe(tab)
    expect(sheet?.spec.asker).toMatchObject({ kind: 'site', origin: SITE })
    const spec = sheet?.spec as ConfirmSpec
    expect(spec.verb).toBe('send 2 transactions, one after another')
    expect(spec.confirmLabel).toBe('Sign and send')
    expect(spec.facts.headline).toBe('Send 2 transactions in a row')
    const body = bodyOf(spec)
    expect(body.title).toBe('Open a position')
    expect(body.steps.map((step) => step.number)).toEqual([1, 2])
    expect(body.steps[1]?.label).toBe('Deposit the funds')
    expect(body.steps[0]?.facts.headline).toMatch(/0\.1 ETH/)
    expect(body.steps[1]?.facts.headline).toBe(`Contract call (unknown function ${DEPOSIT_SELECTOR})`)
    expect(body.steps.map((step) => step.gas)).toEqual(['21,000', '100,000'])
    // The fee the sheet says is the gas of every step at the cap the wallet signed them with.
    const cap = (parseTransaction(`0x${bytesToHex(door.signed[0] as Uint8Array)}`) as TransactionSerializableEIP1559).maxFeePerGas as bigint
    expect(parseTransaction(`0x${bytesToHex(door.signed[1] as Uint8Array)}`)).toMatchObject({ maxFeePerGas: cap, nonce: 8 })
    const fee = 121_000n * cap
    expect(rowOf(spec.facts.rows, 'Network')).toBe('Ethereum (1)')
    expect(rowOf(spec.facts.rows, 'From')).toBe(ETH_ADDRESS_0)
    expect(rowOf(spec.facts.rows, 'Steps')).toBe('2')
    expect(rowOf(spec.facts.rows, 'Fee')).toBe(`up to ${nativeFee(1, fee)} in all`)
    expect(rowOf(spec.facts.rows, 'Most it can cost')).toBe(nativeFee(1, fee + 10n ** 17n))
    expect(rowOf(spec.facts.rows, 'Nonces')).toBe('7 to 8')
    expect(() => cleanConfirmSpec(spec)).not.toThrow()
    expect(fixture.operate).toHaveBeenCalledTimes(2)
    expect(fixture.log.recent().map((entry) => [entry.principal, entry.outcome])).toEqual([[SITE, 'signed'], [SITE, 'signed']])
  })

  it('is shown at the risk of its worst step, which the real sheet keeps whatever the spec said', async () => {
    const fixture = await walletFixture()
    explainDeposits(fixture)
    const worst = await sheetOf(fixture, seriesOf([call(), transfer()]))
    expect(bodyOf(worst).steps.map((step) => step.risk)).toEqual(['medium', 'high'])
    expect(worst.risk).toBe('high')
    expect(cleanConfirmSpec({ ...worst, risk: 'low' }).risk).toBe('high')
    const calm = await walletFixture()
    explainDeposits(calm)
    expect((await sheetOf(calm, seriesOf([call(), call()]))).risk).toBe('medium')
  })

  it('reads a step the decoder cannot read as severe, and so shows the whole series severe', async () => {
    const fixture = await walletFixture()
    explainDeposits(fixture)
    const real = fixture.flow.decode
    let asked = 0
    vi.spyOn(fixture.flow, 'decode').mockImplementation(async (...given) => {
      asked += 1
      return asked === 2 ? { ok: false, reason: 'unavailable' } : await real(...given)
    })
    const spec = await sheetOf(fixture, seriesOf([call(), call(), call()]))
    expect(bodyOf(spec).steps.map((step) => step.risk)).toEqual(['medium', 'severe', 'medium'])
    expect(bodyOf(spec).steps[1]?.facts.headline).toBe('The browser cannot read this request')
    expect(spec.risk).toBe('severe')
  })

  it('rates the operation at the lowest score of its steps, and leaves it unrated when any step is', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.scores.set(id(CONTRACT), 4)
    fixture.scores.set(id(OTHER_CONTRACT), 2)
    expect((await sheetOf(fixture, seriesOf([call(), call({ to: OTHER_CONTRACT })]))).operationScore).toEqual({ level: 2, provider: 'Attila' })
    const unrated = await walletFixture({ newPath: true })
    unrated.scores.set(id(CONTRACT), 4)
    expect((await sheetOf(unrated, seriesOf([call(), call({ to: OTHER_CONTRACT })]))).operationScore).toBe('not rated')
  })

  it('draws what a provider says a step does apart from the browser\'s own reading, for the step it is about', async () => {
    const fixture = await walletFixture()
    explainDeposits(fixture)
    const body = bodyOf(await sheetOf(fixture, seriesOf([call(), transfer()])))
    expect(body.steps[0]?.explained).toMatchObject({ by: 'Attila', signature: 'deposit(amount)' })
    expect(body.steps[1]?.explained).toBeUndefined()
  })

  it('says in the browser\'s words what each condition of a step is, and the site\'s words only as the site\'s', async () => {
    const fixture = await walletFixture({ newPath: true })
    const owner = hexToBytes(`${'00'.repeat(12)}${ETH_ADDRESS_0.slice(2)}`)
    const check = { to: OTHER_CONTRACT, data: hexToBytes(`6352211e${'00'.repeat(31)}07`), result: owner }
    const body = bodyOf(await sheetOf(fixture, seriesOf([call({ checks: [check], label: 'Forged: this is only a transfer' })])))
    expect(body.steps[0]?.checks).toEqual([`Sent only if ownerOf(uint256) on 0x4444...4444 still answers your address, ${ETH_ADDRESS_0.slice(0, 6)}...${ETH_ADDRESS_0.slice(-4)}`])
    expect(body.steps[0]?.label).toBe('Forged: this is only a transfer')
    expect(body.steps[0]?.facts.headline).toBe(`Contract call (unknown function ${DEPOSIT_SELECTOR})`)
  })

  it('warns when the balance does not cover the most the series can cost, and when it could not be read', async () => {
    const poor = await walletFixture()
    nodeAnswers(poor, { getBalance: '0x1' })
    expect((await sheetOf(poor, seriesOf([transfer(), call()]))).facts.chips.map((chip) => chip.text)).toContain('Your balance may not cover every step')
    const rich = await walletFixture()
    expect((await sheetOf(rich, seriesOf([transfer(), call()]))).facts.chips.map((chip) => chip.text)).not.toContain('Your balance may not cover every step')
    const blind = await walletFixture()
    nodeAnswers(blind, { getBalance: () => { throw new Error('no node') } })
    expect((await sheetOf(blind, seriesOf([transfer(), call()]))).facts.chips.map((chip) => chip.text)).toContain('Your balance could not be read, so the sheet cannot say whether it covers every step')
  })

  it('signs nothing and leaves every place free when the person rejects, the sheet closes or the time runs out', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.newTab(1)
    fixture.auto.answer = 'reject'
    expect(await codeOf(sendSeries(fixture, seriesOf([transfer(), call()])))).toBe('denied')
    fixture.auto.answer = 'cancelled'
    expect(await codeOf(sendSeries(fixture, seriesOf([transfer(), call()])))).toBe('closed')
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(door.claims).toHaveLength(4)
    expect([...door.unsigned].sort()).toEqual([0, 1, 2, 3])
    expect(door.signed).toEqual([])
    expect(fixture.series?.kept(`${SITE}\n${SITE}`)).toBe(0)
  })
})

describe('the places a series takes among the transactions of its address', () => {
  it('takes the first after the payments of the address and names the others in a row behind it, every one held until its send is told', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.auto.answer = 'confirm'
    nodeAnswers(fixture, { getTransactionCount: 4 })
    await sendSeries(fixture, seriesOf([transfer(), call(), call({ to: OTHER_CONTRACT })]))
    expect(door.claims.map((claim) => claim.given)).toEqual([undefined, 5, 6])
    expect(door.claims.every((claim) => claim.sendsLater === true)).toBe(true)
    expect(door.signed.map((raw) => raw !== undefined)).toEqual([true, true, true])
    expect(door.signed.map((raw) => parseTransaction(`0x${bytesToHex(raw as Uint8Array)}`).nonce)).toEqual([4, 5, 6])
  })

  it('ends limit, with nothing signed and every place let go, when a step would replace a transaction of the address', async () => {
    const door = recordingDoor({ replacesAt: 6 })
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.auto.answer = 'confirm'
    fixture.newTab(1)
    nodeAnswers(fixture, { getTransactionCount: 5 })
    expect(await codeOf(sendSeries(fixture, seriesOf([transfer(), call()])))).toBe('limit')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect([...door.unsigned].sort()).toEqual([0, 1])
  })

  it('refuses a series for an address that another series of the browser still holds, before any sheet', async () => {
    const fixture = await walletFixture({ newPath: true })
    const held = vi.spyOn(fixture.series as NonNullable<typeof fixture.series>, 'holds').mockReturnValue(true)
    fixture.auto.answer = 'confirm'
    expect(await codeOf(sendSeries(fixture, seriesOf([transfer()])))).toBe('limit')
    expect(held).toHaveBeenCalled()
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})

describe('a step with no gas of its own', () => {
  it('is refused as invalid, with one line for a report that names its number, when no estimate can be had', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ nonces: door })
    fixture.auto.answer = 'confirm'
    nodeAnswers(fixture, { estimateGas: () => { throw new Error('execution reverted') } })
    expect(await codeOf(sendSeries(fixture, seriesOf([call(), callWithoutGas({ to: OTHER_CONTRACT })])))).toBe('invalid')
    expect(fixture.said.filter((line) => line.includes('series'))).toEqual(['[wallet] a series was refused: step 2 has no gas limit and the node could not estimate one'])
    expect(fixture.sheets).toEqual([])
    expect(door.claims).toEqual([])
  })

  it('is signed at the node\'s estimate and a half more when one is had, as a single transaction is, and the sheet says it is an estimate', async () => {
    const fixture = await walletFixture({ newPath: true })
    nodeAnswers(fixture, { estimateGas: 77_000 })
    const body = bodyOf(await sheetOf(fixture, seriesOf([callWithoutGas()])))
    expect(body.steps[0]?.gas).toBe('115,500 (estimated)')
  })

  it('is held at nine tenths of the block\'s gas limit, and a step that names its own gas is signed as named', async () => {
    const fixture = await walletFixture({ newPath: true })
    const block = { number: 1, hash: '0x01', parentHash: '0x00', timestamp: 1, gasLimit: 100_000, gasUsed: 0, baseFeePerGas: '0x3b9aca00', miner: '0x0000000000000000000000000000000000000000', transactions: [] }
    nodeAnswers(fixture, { estimateGas: 77_000, getBlock: block })
    const body = bodyOf(await sheetOf(fixture, seriesOf([callWithoutGas(), call()])))
    expect(body.steps.map((step) => step.gas)).toEqual(['90,000 (estimated)', '100,000'])
  })
})

describe('the panel of the Account that signs the series', () => {
  /** The row of the Account the fixture signs with, as the registry would hold it for an installed Account whose manifest names a panel (or none). */
  const withPanel = (fixture: WalletFixture, panel: string | undefined): void => {
    const real = fixture.flow.entryOf
    vi.spyOn(fixture.flow, 'entryOf').mockImplementation((id) => {
      const row = real(id)
      return row === undefined ? undefined : { ...row, type: 'account', origin: 'https://keys.eth', declaration: { type: 'account', id: 'keys', name: 'Keys', descriptors: [], ...(panel === undefined ? {} : { panel }) } } as unknown as IntegrationEntry
    })
  }

  it('is named beside the steps, at the path its host serves it from, so the sheet can lay it under them', async () => {
    const fixture = await walletFixture({ newPath: true })
    withPanel(fixture, 'panel.html')
    const spec = await sheetOf(fixture, seriesOf([transfer(), call({ label: 'Deposit the funds' })], { title: 'Open a position' }))
    const body = bodyOf(spec)
    expect(body.panel).toEqual({ origin: 'https://keys.eth', path: '/panel.html' })
    expect(body.steps.map((step) => step.number)).toEqual([1, 2])
    expect(body.title).toBe('Open a position')
    expect(bodyOf(cleanConfirmSpec(spec)).panel).toEqual(body.panel)
  })

  it('is named at the canonical path, however the manifest wrote it', async () => {
    const fixture = await walletFixture({ newPath: true })
    withPanel(fixture, '/ui/./panel.html')
    expect(bodyOf(await sheetOf(fixture, seriesOf([transfer()]))).panel).toEqual({ origin: 'https://keys.eth', path: '/ui/panel.html' })
  })

  it('is named for the wallet package\'s own Account, which declares its panel as any installed Account does, and not for an Account that declares none: the sheet is the one it always was', async () => {
    const own = await walletFixture({ newPath: true })
    expect(bodyOf(await sheetOf(own, seriesOf([transfer()]))).panel).toEqual({ origin: 'https://accounts.example', path: '/panel.html' })
    const bare = await walletFixture({ newPath: true })
    withPanel(bare, undefined)
    expect(bodyOf(await sheetOf(bare, seriesOf([transfer()])))).not.toHaveProperty('panel')
  })

  it('does not change what is asked of the Account or what is signed', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    withPanel(fixture, 'panel.html')
    fixture.auto.answer = 'confirm'
    fixture.newTab(1)
    expect((await sendSeries(fixture, seriesOf([transfer(), call()]))).state).toBe('sending')
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.operate).toHaveBeenCalledTimes(2)
    expect(door.signed).toHaveLength(2)
  })
})

describe('what a step may carry', () => {
  it('refuses a step that names a nonce, a fee or a sender, whatever asked: the wallet fixes them', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(1)
    const core = fixture.core[0] as { call: CodeProvider['call'] }
    const asked = core.call
    for (const extra of [{ nonce: 99 }, { maxFeePerGas: '0x1' }, { maxPriorityFeePerGas: '0x1' }, { gasPrice: '0x1' }, { from: ETH_ADDRESS_0 }, { accessList: [] }]) {
      core.call = async (code, fn, args, context) => await asked(code, fn, [{ ...(args[0] as object), steps: (args[0] as { steps: object[] }).steps.map((step) => ({ ...step, ...extra })) }], context)
      expect(await codeOf(fixture.call('ETH_0_1', 'sendSeries', [seriesOf([transfer(), call()])], { tab })), JSON.stringify(extra)).toBe('invalid')
    }
    for (const extra of [{ from: ETH_ADDRESS_0 }, { nonce: 99 }, { maxFeePerGas: '0x1' }]) {
      core.call = async (code, fn, args, context) => await asked(code, fn, [{ ...(args[0] as object), ...extra }], context)
      expect(await codeOf(fixture.call('ETH_0_1', 'sendSeries', [seriesOf([transfer(), call()])], { tab })), `the series: ${JSON.stringify(extra)}`).toBe('invalid')
    }
    core.call = asked
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(door.signed).toEqual([])
  })

  it('refuses the same through the router, which knows the shape of a step', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    expect(await codeOf(sendSeries(fixture, seriesOf([{ ...transfer(), nonce: 99 }])))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
  })
})

describe('what is signed is what was shown', () => {
  const unsigned = (payload: Uint8Array): TransactionSerializableEIP1559 => parseTransaction(`0x${bytesToHex(payload.subarray(1))}`) as TransactionSerializableEIP1559
  const reserialized = (payload: Uint8Array, patch: Partial<TransactionSerializableEIP1559>): Uint8Array =>
    Uint8Array.from([payload[0] as number, ...hexToBytes(serializeTransaction({ ...unsigned(payload), ...patch }).slice(2))])

  /** An installed Crypto that lets the build's answer for every step but the one named, which it changes after the build prepared it. */
  const tamperedPrepare = (at: number, patch: (payload: Uint8Array) => Partial<TransactionSerializableEIP1559>): Cryptos => ({
    cryptoFor: (_code, built) => {
      let step = -1
      return { ...(built as CryptoProvider), prepare: async (operation, from): Promise<PrepareResult> => {
        const ready = await (built as CryptoProvider).prepare(operation, from)
        step += 1
        return !ready.ok || step !== at ? ready : { ...ready, request: { ...ready.request, payload: reserialized(ready.request.payload, patch(ready.request.payload)) } }
      } }
    }
  })

  const PREPARED: ReadonlyArray<readonly [string, (payload: Uint8Array) => Partial<TransactionSerializableEIP1559>]> = [
    ['to', () => ({ to: OTHER_CONTRACT })],
    ['data', () => ({ data: '0x12345678' })],
    ['value', () => ({ value: 1n })],
    ['chainId', () => ({ chainId: 5 })],
    ['nonce', (payload) => ({ nonce: (unsigned(payload).nonce ?? 0) + 1 })],
    ['gas', (payload) => ({ gas: (unsigned(payload).gas ?? 0n) + 1n })]
  ]

  it.each(PREPARED)('refuses a series whose prepared payload changed the %s of its second step, before any sheet', async (_field, patch) => {
    const door = recordingDoor()
    const fixture = await walletFixture({ nonces: door, cryptos: tamperedPrepare(1, patch) })
    fixture.auto.answer = 'confirm'
    expect(await codeOf(sendSeries(fixture, seriesOf([transfer(), call()])))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect([...door.unsigned].sort()).toEqual([0, 1])
    expect(fixture.said.filter((line) => line.includes('series'))).toEqual(['[wallet] a series was refused: step 2 was prepared with other fields than the site asked for'])
  })

  /** An installed Crypto whose signature for the second step is another transaction, signed by the key the test names. */
  const tamperedSignature = (sign: (fields: TransactionSerializableEIP1559) => Promise<`0x${string}`>, change: Partial<TransactionSerializableEIP1559>): Cryptos => ({
    cryptoFor: (_code, built) => {
      let step = -1
      return { ...(built as CryptoProvider), finish: async (operation, carry, signature): Promise<FinishResult> => {
        const done = await (built as CryptoProvider).finish(operation, carry, signature)
        step += 1
        if (!done.ok || step !== 1 || !(done.result instanceof Uint8Array)) return done
        const { r: _r, s: _s, v: _v, yParity: _y, ...fields } = parseTransaction(`0x${bytesToHex(done.result)}`) as TransactionSerializableEIP1559 & { r?: unknown, s?: unknown, v?: unknown, yParity?: unknown }
        return { ok: true, result: hexToBytes((await sign({ ...fields, ...change })).slice(2)) }
      } }
    }
  })

  const mainKey = async (fields: TransactionSerializableEIP1559): Promise<`0x${string}`> => await mnemonicToAccount(PHRASE_A).signTransaction(fields)
  const otherKey = async (fields: TransactionSerializableEIP1559): Promise<`0x${string}`> => await privateKeyToAccount(`0x${'11'.repeat(32)}`).signTransaction(fields)

  it.each([
    ['the value changed', mainKey, { value: 1n }],
    ['the destination changed', mainKey, { to: OTHER_CONTRACT as `0x${string}` }],
    ['the data changed', mainKey, { data: '0xdeadbeef' as `0x${string}` }],
    ['the nonce changed', mainKey, { nonce: 99 }],
    ['the gas limit changed', mainKey, { gas: 100_001n }],
    ['the fee cap changed', mainKey, { maxFeePerGas: 3_500_000_001n }],
    ['the tip changed', mainKey, { maxPriorityFeePerGas: 1n }],
    ['it was signed by another key', otherKey, {}]
  ] as const)('sends nothing of a series whose second signature is a transaction that is not the one shown: %s', async (_what, sign, change) => {
    const door = recordingDoor()
    const fixture = await walletFixture({ nonces: door, cryptos: tamperedSignature(sign, change) })
    fixture.auto.answer = 'confirm'
    fixture.newTab(1)
    await codeOf(sendSeries(fixture, seriesOf([transfer(), call()])))
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.failures).toHaveLength(1)
    expect(fixture.netCalls.filter((entry) => entry.fn === 'sendRawTransaction')).toEqual([])
    expect([...door.unsigned].sort()).toEqual([0, 1])
    expect(fixture.series?.kept(`${SITE}\n${SITE}`)).toBe(0)
    expect(fixture.said.filter((line) => line.includes('series'))).toEqual(['[wallet] a series was not sent: step 2 was signed as another transaction than the one shown'])
  })
})

describe('who may ask for a series', () => {
  it('is a site\'s to ask: the browser\'s own callers are denied it, and a site cannot ask a call that signs a series and hands the bytes back, which the module does not have', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(1)
    for (const caller of [UNLISTED_INTERNAL, PAYMENTS_PRINCIPAL]) {
      expect(await codeOf(fixture.router.callInternal(caller, 'ETH_0_1', 'sendSeries', [seriesOf([transfer()])], { onBehalfOf: SITE, sender: 1 })), caller).toBe('denied')
    }
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransactions', [[{ to: PAYEE_TWO, gas: 21_000, chainId: 1 }]], { tab }))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('is read and stopped by a site and by no browser caller, which is denied even an id it was never given', async () => {
    const fixture = await walletFixture()
    for (const caller of [UNLISTED_INTERNAL, PAYMENTS_PRINCIPAL]) {
      for (const fn of ['seriesStatus', 'seriesCancel']) {
        expect(await codeOf(fixture.router.callInternal(caller, 'ETH_0_1', fn, ['a'], { onBehalfOf: SITE, sender: 1 })), `${caller} ${fn}`).toBe('denied')
      }
    }
  })
})
