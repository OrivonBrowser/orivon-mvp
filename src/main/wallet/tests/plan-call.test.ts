import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { parseTransaction, serializeTransaction } from 'viem'
import { mnemonicToAccount } from 'viem/accounts'
import type { TransactionSerializableEIP1559 } from 'viem'
import { afterEach, describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { encodeUpload } from '../../../packages/ethfs/integration/library/encoding.js'
import { FakeChain } from '../../../packages/ethfs/integration/library/tests/chain.test-helpers.js'
import { planWrite } from '../../../packages/ethfs/integration/library/write.js'
import type { CryptoProvider, FinishResult, PrepareResult } from '../../../wallet/crypto.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createConnections } from '../connections.js'
import { ADDRESS_AWAITS_WORDS } from '../../standards/page-words.js'
import { isAddressHeld } from '../../standards/standard-router.js'
import type { SeriesProgress } from '../series-store.js'
import { createWalletConnect } from '../wallet-connect.js'
import { PHRASE_A } from './phrases.js'
import { call, nodeAnswers, OTHER_CONTRACT, PAYEE, recordingDoor, rowOf, sendSeries, seriesOf, transfer } from './series-support.js'
import { codeOf, INTEGRATION, MINED, nextSheet, OTHER_SITE, SITE, walletFixture } from './wallet-fixture.js'
import type { FixtureOptions, WalletFixture } from './wallet-fixture.js'

afterEach(() => { setProblemNoter(() => undefined) })

/** A key shaped like an internal principal that no list holds: the router's internal door refuses it before any provider is asked, so the wallet is never reached. */
const UNLISTED_INTERNAL = 'internal:unlisted'

interface Step { to: string, data: Uint8Array, gas: number }

/** Bytes that do not compress, the same for the same seed. */
function noise (size: number, seed: number): Uint8Array {
  const out = new Uint8Array(size)
  let state = (2_463_534_242 + seed) >>> 0
  for (let at = 0; at < size; at++) {
    state ^= state << 13
    state >>>= 0
    state ^= state >>> 17
    state ^= state << 5
    state >>>= 0
    out[at] = state & 255
  }
  return out
}

/** The steps a plan that stores `count` files is made of, as the library plans them: a data contract for each piece of a file, and the file. */
async function storage (count = 1, size = 20): Promise<Step[]> {
  const chain = new FakeChain()
  const steps: Step[] = []
  for (let i = 0; i < count; i++) {
    const upload = encodeUpload(noise(size, i), `site/f${String(i)}.txt`, { type: 'text/plain' })
    const plan = await planWrite(chain.reader(), { chainId: 1, filename: upload.filename, content: upload.content, metadata: upload.metadata })
    steps.push(...plan.transactions.map((tx) => ({ to: tx.to, data: tx.data, gas: tx.gas })))
  }
  return steps
}

const planOf = (steps: readonly unknown[], chainId = 1): Record<string, unknown> => ({ chainId, steps })

/** An integration of the person's asks for a plan for the site, on the tab of the site: what the browser's own EthFS will do once it is one. */
async function askFor (fixture: WalletFixture, plan: unknown, options: { readonly caller?: string, readonly onBehalfOf?: string } = {}): Promise<SeriesProgress> {
  return await fixture.call('ETH_0_1', 'sendPlan', [plan], { caller: options.caller ?? INTEGRATION, onBehalfOf: options.onBehalfOf ?? SITE, sender: 4 }) as SeriesProgress
}

const OWNER = `${INTEGRATION}\n${SITE}`

async function untilEnds (fixture: WalletFixture, id: string, owner = OWNER): Promise<SeriesProgress> {
  for (let turn = 0; turn < 600; turn += 1) {
    const status = fixture.series?.status(owner, id)
    if (status !== undefined && status.state !== 'sending' && status.state !== 'stopping') return status
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('the plan did not end')
}

/** What the fixture's node was handed to send, and a gate on the receipts: until it opens, no transaction is in a block. */
function watched (fixture: WalletFixture, options: { readonly open?: boolean, readonly status?: number, readonly code?: Uint8Array } = {}): { readonly sent: Uint8Array[], readonly asked: unknown[][], readonly gate: { open: boolean } } {
  const sent: Uint8Array[] = []
  const asked: unknown[][] = []
  const gate = { open: options.open ?? true }
  nodeAnswers(fixture, {
    sendRawTransaction: (args: readonly unknown[]) => { sent.push(args[0] as Uint8Array); return `0x${bytesToHex(args[0] as Uint8Array).slice(-64)}` },
    getTransactionReceipt: () => gate.open ? { ...MINED, status: options.status ?? 1 } : null,
    getCode: (args: readonly unknown[]) => { asked.push([...args]); return options.code ?? new Uint8Array(0) }
  })
  return { sent, asked, gate }
}

const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 40)) }

const nonceOf = (raw: Uint8Array): number => parseTransaction(`0x${bytesToHex(raw)}`).nonce as number

describe('a plan of storage asked for by an integration', () => {
  it('asks once, on the tab of the site, naming the integration beside the site, and answers the id and the state of each step: never a signed byte', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    const { sent } = watched(fixture)
    const steps = await storage(2)
    const progress = await askFor(fixture, planOf(steps))
    const ended = await untilEnds(fixture, progress.id)
    expect(fixture.sheets).toHaveLength(1)
    const sheet = fixture.sheets[0]
    expect(sheet?.contents).toBe(tab)
    const spec = sheet?.spec
    expect(spec?.asker).toEqual({ kind: 'internal', label: 'The integration from https://attila.example' })
    expect(spec?.onBehalfOf).toBe(SITE)
    expect(spec?.verb).toBe('send 4 transactions, one after another')
    expect(rowOf(spec?.facts.rows ?? [], 'Asks you to')).toBe('store 2 files on Ethereum (EthFS)')
    expect(spec?.confirmLabel).toBe('Sign and send')
    expect(spec?.facts.headline).toBe('Store 2 files on EthFS with 4 transactions')
    expect(rowOf(spec?.facts.rows ?? [], 'Sent')).toContain('one after another')
    expect(Object.keys(progress).sort()).toEqual(['chainId', 'id', 'state', 'steps'])
    expect(Object.keys(progress.steps[0] as object).sort()).toEqual(['block', 'check', 'cost', 'error', 'hash', 'reason', 'state'])
    expect(ended).toMatchObject({ state: 'done', chainId: 1 })
    expect(ended.steps.map((step) => step.state)).toEqual(['mined', 'mined', 'mined', 'mined'])
    expect(sent.map(nonceOf)).toEqual([0, 1, 2, 3])
    const everything = JSON.stringify([progress, ended])
    for (const raw of sent) expect(everything).not.toContain(bytesToHex(raw))
  })

  it('signs exactly the transactions it showed: the destinations and data asked, the gas asked, nothing sent along and no access list', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const { sent } = watched(fixture)
    const steps = await storage(1)
    await untilEnds(fixture, (await askFor(fixture, planOf(steps))).id)
    const parsed = sent.map((raw) => parseTransaction(`0x${bytesToHex(raw)}`))
    expect(parsed.map((tx) => tx.to?.toLowerCase())).toEqual(steps.map((step) => step.to.toLowerCase()))
    expect(parsed.map((tx) => tx.data)).toEqual(steps.map((step) => `0x${bytesToHex(step.data)}`))
    expect(parsed.map((tx) => tx.gas)).toEqual(steps.map((step) => BigInt(step.gas)))
    expect(parsed.every((tx) => (tx.value ?? 0n) === 0n)).toBe(true)
  })

  it('pays from the address the site was given, not the integration\'s own, so the integration only ever sees the hashes', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    watched(fixture)
    const connections = createConnections({ triage: fixture.triage, log: () => {} })
    const offer = await createWalletConnect({ service: fixture.service, triage: fixture.triage, connections }).offer(SITE, SITE, [{ code: 'ETH_0_1', group: 'addresses' }], { unlock: false, autoConnectOn: true })
    await offer?.settle('asked', { codes: ['ETH_0_1'], separate: true })
    const own = await fixture.service.siteAddress(SITE, 'ETH_0_1')
    const integrations = await fixture.service.siteAddress(INTEGRATION, 'ETH_0_1')
    expect(own.ok && integrations.ok && own.address.path !== integrations.address.path).toBe(true)
    fixture.operate.mockClear()
    await untilEnds(fixture, (await askFor(fixture, planOf(await storage(1)))).id)
    const signers = fixture.operate.mock.calls.map((each) => JSON.stringify(each))
    expect(own.ok && signers.length > 0 && signers.every((line) => line.includes(own.address.path))).toBe(true)
    expect(integrations.ok && signers.some((line) => line.includes(integrations.address.path))).toBe(false)
  })

  it('is refused before any sheet when the integration asks on its own behalf: the plan pays only for a site that started the call', async () => {
    const notes: NewProblem[] = []
    setProblemNoter((problem) => { notes.push(problem); return undefined })
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.auto.answer = 'confirm'
    watched(fixture)
    expect(await codeOf(fixture.call('ETH_0_1', 'sendPlan', [planOf(await storage(1))], { caller: INTEGRATION }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.netCalls.filter((entry) => entry.fn === 'sendRawTransaction')).toEqual([])
    expect(door.claims).toEqual([])
    expect(fixture.series?.kept(`${INTEGRATION}\n${INTEGRATION}`)).toBe(0)
    expect(notes).toMatchObject([{ area: 'wallet', code: 'plan-without-site', detail: `principal ${INTEGRATION}` }])
  })

  it('is refused before any sheet when the call is nested under another integration: its root is no site', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    watched(fixture)
    const parent = 'integration:https://other.example#scores'
    expect(await codeOf(askFor(fixture, planOf(await storage(1)), { onBehalfOf: parent }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(door.claims).toEqual([])
    expect(fixture.series?.kept(`${INTEGRATION}\n${parent}`)).toBe(0)
  })

  it('is asked of a site as it is of an integration: the site\'s own storage is named by the site', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(1)
    watched(fixture)
    const progress = await fixture.call('ETH_0_1', 'sendPlan', [planOf(await storage(1))], { tab }) as SeriesProgress
    expect(fixture.sheets[0]?.spec.asker).toMatchObject({ kind: 'site', origin: SITE })
    expect((await untilEnds(fixture, progress.id, `${SITE}\n${SITE}`)).state).toBe('done')
  })

  it('reads the chain for the whole plan, not once for each transaction', async () => {
    const readsOf = async (files: number) => {
      const fixture = await walletFixture({ newPath: true })
      fixture.auto.answer = 'confirm'
      fixture.newTab(4)
      watched(fixture)
      const { steps } = await untilEnds(fixture, (await askFor(fixture, planOf(await storage(files)))).id)
      const count = (fn: string): number => fixture.netCalls.filter((entry) => entry.fn === fn).length
      return { steps: steps.length, transactionCount: count('getTransactionCount'), chainId: count('chainId') }
    }
    const [small, large] = [await readsOf(1), await readsOf(3)]
    expect(large.steps).toBeGreaterThan(small.steps)
    // The Crypto names the line of the address, says its next number once the address is free, and reads the chain id once more to prepare: the same for a plan of any size.
    for (const reads of [small, large]) expect(reads).toMatchObject({ transactionCount: 2, chainId: 3 })
  })
})

describe('what a plan may sign: storage and nothing else', () => {
  it.each([
    ['an unknown call', async () => [call()]],
    ['a plain transfer, which carries no data', async () => [{ to: PAYEE, gas: 21_000 }]],
    ['storage with one unknown call among it', async () => [...await storage(1), call()]],
    ['the data contracts of a file and no file', async () => (await storage(1)).slice(0, 1)],
    ['a call to the file store that is not the one that registers a file', async () => (await storage(1)).map((step, at) => at === 1 ? { ...step, data: Uint8Array.from([...step.data, 0]) } : step)]
  ] as const)('refuses %s before any sheet, with nothing signed or held', async (_what, build) => {
    const door = recordingDoor()
    const fixture = await walletFixture({ nonces: door })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    expect(await codeOf(askFor(fixture, planOf(await build())))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.netCalls.filter((entry) => entry.fn === 'sendRawTransaction')).toEqual([])
    expect([...door.unsigned].sort()).toEqual(door.claims.map((_claim, at) => at))
    expect(fixture.said.filter((line) => line.includes('plan'))).toEqual(['[wallet] a plan was refused before any sheet: it is not storage alone'])
  })

  it('has no field for a value, a nonce, a fee or a sender, and takes at most 256 steps and the chain the browser uses: the wallet refuses any other shape', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const [chunk] = await storage(1)
    for (const extra of [{ value: '0x1' }, { nonce: 5 }, { chainId: 11155111 }, { maxFeePerGas: '0x1' }, { from: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94' }]) {
      expect(await codeOf(askFor(fixture, planOf([{ ...chunk, ...extra }]))), JSON.stringify(extra)).toBe('invalid')
    }
    expect(await codeOf(askFor(fixture, planOf(Array.from({ length: 257 }, () => chunk)))), 'too many steps').toBe('invalid')
    expect(await codeOf(askFor(fixture, planOf([]))), 'no step').toBe('invalid')
    expect(await codeOf(askFor(fixture, planOf([chunk], 5))), 'another network').toBe('invalid')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('carries at most 960,000 bytes of data in all: a plan of storage over it is refused, and one just under it is shown', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'reject'
    fixture.newTab(4)
    const bytesOf = (steps: readonly Step[]): number => steps.reduce((sum, step) => sum + step.data.length, 0)
    const over = await storage(1, 1_000_000)
    expect(bytesOf(over)).toBeGreaterThan(960_000)
    expect(await codeOf(askFor(fixture, planOf(over)))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
    const under = await storage(1, 700_000)
    expect(bytesOf(under)).toBeLessThanOrEqual(960_000)
    expect(await codeOf(askFor(fixture, planOf(under)))).toBe('denied')
    expect(fixture.sheets).toHaveLength(1)
  })
})

describe('what is signed is what the sheet showed', () => {
  type Cryptos = NonNullable<FixtureOptions['cryptos']>
  const unsigned = (payload: Uint8Array): TransactionSerializableEIP1559 => parseTransaction(`0x${bytesToHex(payload.subarray(1))}`) as TransactionSerializableEIP1559

  /** An installed Crypto that prepares the second step as another transaction than the one asked. */
  const tamperedPrepare = (patch: (payload: Uint8Array) => Partial<TransactionSerializableEIP1559>): Cryptos => ({
    cryptoFor: (_code, built) => {
      let step = -1
      return { ...(built as CryptoProvider), prepare: async (operation, from): Promise<PrepareResult> => {
        const ready = await (built as CryptoProvider).prepare(operation, from)
        step += 1
        if (!ready.ok || step !== 1) return ready
        const payload = Uint8Array.from([ready.request.payload[0] as number, ...hexToBytes(serializeTransaction({ ...unsigned(ready.request.payload), ...patch(ready.request.payload) }).slice(2))])
        return { ...ready, request: { ...ready.request, payload } }
      } }
    }
  })

  /** An installed Crypto whose signature for the second step is a transaction that was changed after the sheet. */
  const tamperedSignature = (change: Partial<TransactionSerializableEIP1559>): Cryptos => ({
    cryptoFor: (_code, built) => {
      let step = -1
      return { ...(built as CryptoProvider), finish: async (operation, carry, signature): Promise<FinishResult> => {
        const done = await (built as CryptoProvider).finish(operation, carry, signature)
        step += 1
        if (!done.ok || step !== 1 || !(done.result instanceof Uint8Array)) return done
        const { r: _r, s: _s, v: _v, yParity: _y, ...fields } = parseTransaction(`0x${bytesToHex(done.result)}`) as TransactionSerializableEIP1559 & { r?: unknown, s?: unknown, v?: unknown, yParity?: unknown }
        return { ok: true, result: hexToBytes((await mnemonicToAccount(PHRASE_A).signTransaction({ ...fields, ...change })).slice(2)) }
      } }
    }
  })

  it.each([
    ['to', () => ({ to: OTHER_CONTRACT as `0x${string}` })],
    ['data', () => ({ data: '0x12345678' as `0x${string}` })],
    ['value', () => ({ value: 1n })],
    ['gas', (payload: Uint8Array) => ({ gas: (unsigned(payload).gas ?? 0n) + 1n })]
  ] as const)('refuses a plan whose prepared payload changed the %s of its second step, before any sheet', async (_field, patch) => {
    const door = recordingDoor()
    const fixture = await walletFixture({ nonces: door, cryptos: tamperedPrepare(patch) })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    expect(await codeOf(askFor(fixture, planOf(await storage(1))))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect([...door.unsigned].sort()).toEqual([0, 1])
    expect(fixture.said.filter((line) => line.includes('plan'))).toEqual(['[wallet] a plan was refused: step 2 was prepared with other fields than the caller asked for'])
  })

  it.each([
    ['the value changed', { value: 1n }],
    ['the data changed', { data: '0xdeadbeef' as `0x${string}` }],
    ['the destination changed', { to: OTHER_CONTRACT as `0x${string}` }]
  ] as const)('sends nothing of a plan whose second signature is not the transaction shown: %s', async (_what, change) => {
    const door = recordingDoor()
    const fixture = await walletFixture({ nonces: door, cryptos: tamperedSignature(change) })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    await codeOf(askFor(fixture, planOf(await storage(1))))
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.failures).toHaveLength(1)
    expect(fixture.netCalls.filter((entry) => entry.fn === 'sendRawTransaction')).toEqual([])
    expect([...door.unsigned].sort()).toEqual([0, 1])
    expect(fixture.series?.kept(OWNER)).toBe(0)
    expect(fixture.said.filter((line) => line.includes('plan'))).toEqual(['[wallet] a plan was not sent: step 2 was signed as another transaction than the one shown'])
  })

  it('signs nothing and holds nothing when the person rejects, and the caller is told it was denied', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.newTab(4)
    fixture.auto.answer = 'reject'
    expect(await codeOf(askFor(fixture, planOf(await storage(1))))).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.netCalls.filter((entry) => entry.fn === 'sendRawTransaction')).toEqual([])
    expect([...door.unsigned].sort()).toEqual([0, 1])
    expect(fixture.series?.kept(OWNER)).toBe(0)
  })
})

describe('how a plan is sent', () => {
  it('sends each transaction after the receipt of the one before, and each once', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    watched(fixture)
    await untilEnds(fixture, (await askFor(fixture, planOf(await storage(2)))).id)
    const wire = fixture.netCalls.map((entry) => entry.fn).filter((fn) => fn === 'sendRawTransaction' || fn === 'getTransactionReceipt')
    expect(wire).toEqual(Array.from({ length: 4 }, () => ['sendRawTransaction', 'getTransactionReceipt']).flat())
  })

  it('takes a data contract another transaction created meanwhile as mined: its step reverted and the contract is at its address', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const { asked } = watched(fixture, { status: 0, code: Uint8Array.from([0, 1, 2]) })
    const steps = await storage(1)
    const ended = await untilEnds(fixture, (await askFor(fixture, planOf(steps))).id)
    // The data contract's step reverted and the contract is there, so the plan goes on to the file, whose own revert ends it.
    expect(ended.steps.map((step) => step.state)).toEqual(['mined', 'failed'])
    expect(ended.state).toBe('failed')
    expect(asked).toHaveLength(1)
    expect(asked[0]?.[0]).toMatch(/^0x[0-9a-f]{40}$/)
    expect(asked[0]?.[1]).toBe('latest')
  })

  it('stops at a data contract that reverted and is not there, and sends nothing after it', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const { sent } = watched(fixture, { status: 0, code: new Uint8Array(0) })
    const ended = await untilEnds(fixture, (await askFor(fixture, planOf(await storage(1)))).id)
    expect(ended.steps.map((step) => step.state)).toEqual(['failed', 'skipped'])
    expect(sent).toHaveLength(1)
  })

  it('goes on when the page that asked has gone, and is read and stopped by the caller and the site it works for and by no other', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    const { gate } = watched(fixture, { open: false })
    const progress = await askFor(fixture, planOf(await storage(1)))
    tab.alive = false
    const asOwner = { caller: INTEGRATION, onBehalfOf: SITE, sender: 4 }
    expect((await fixture.call('ETH_0_1', 'planStatus', [progress.id], asOwner) as SeriesProgress).state).toBe('sending')
    for (const other of [{ caller: INTEGRATION, onBehalfOf: OTHER_SITE, sender: 4 }, { caller: 'integration:https://other.example#scores', onBehalfOf: SITE, sender: 4 }]) {
      expect(await fixture.call('ETH_0_1', 'planStatus', [progress.id], other)).toBeNull()
      expect(await fixture.call('ETH_0_1', 'planCancel', [progress.id], other)).toBe(false)
    }
    expect(await fixture.call('ETH_0_1', 'planCancel', [progress.id], asOwner)).toBe(true)
    expect(await fixture.call('ETH_0_1', 'planCancel', [progress.id], asOwner)).toBe(false)
    gate.open = true
    expect((await untilEnds(fixture, progress.id)).state).toBe('cancelled')
  })

  it('lets one plan or series at a time send from an address: a second is told an earlier transaction is in the way, before any sheet', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const { gate } = watched(fixture, { open: false })
    const first = await askFor(fixture, planOf(await storage(1)))
    const second = await askFor(fixture, planOf(await storage(1, 21))).then(() => undefined, (error: unknown) => error as { code?: string })
    expect(second?.code).toBe('limit')
    expect(isAddressHeld(second)).toBe(true)
    expect(fixture.sheets).toHaveLength(1)
    gate.open = true
    await untilEnds(fixture, first.id)
  })
})

describe('one plan or series at a time is asked about from an address', () => {
  /** What a call ended with, or undefined when it answered. */
  const refusal = async (work: Promise<unknown>): Promise<{ readonly code?: string, readonly message?: string } | undefined> => await work.then(() => undefined, (error: unknown) => error as { code?: string, message?: string })

  it('gives two plans asked for together one sheet: the second is refused `limit` before any sheet or claim, and after a Reject a third gets its sheet', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.auto.answer = 'reject'
    fixture.newTab(4)
    const steps = [await storage(1), await storage(1, 21), await storage(1, 22)]
    const first = refusal(askFor(fixture, planOf(steps[0] as Step[])))
    const second = refusal(askFor(fixture, planOf(steps[1] as Step[])))
    const refused = await second
    expect(refused?.code).toBe('limit')
    expect(isAddressHeld(refused)).toBe(true)
    expect(refused?.message).toBe(ADDRESS_AWAITS_WORDS)
    expect((await first)?.code).toBe('denied')
    expect(fixture.sheets).toHaveLength(1)
    expect(door.claims).toHaveLength((steps[0] as Step[]).length)
    expect((await refusal(askFor(fixture, planOf(steps[2] as Step[]))))?.code).toBe('denied')
    expect(fixture.sheets).toHaveLength(2)
    expect(door.claims).toHaveLength((steps[0] as Step[]).length + (steps[2] as Step[]).length)
  })

  it('refuses a plan asked for while another awaits the person\'s answer, before any sheet or claim, and lets the person answer the first', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.newTab(4)
    const first = refusal(askFor(fixture, planOf(await storage(1))))
    const open = await nextSheet(fixture)
    // Whatever opens from here is answered at once, so that a second sheet would show as a denial and not as a call that never ends.
    fixture.auto.answer = 'reject'
    const refused = await refusal(askFor(fixture, planOf(await storage(1, 21))))
    expect(refused?.code).toBe('limit')
    expect(refused?.message).toBe(ADDRESS_AWAITS_WORDS)
    expect(isAddressHeld(refused)).toBe(true)
    expect(fixture.sheets).toHaveLength(1)
    expect(door.claims).toHaveLength(2)
    fixture.auto.answer = undefined
    open.answer('reject')
    expect((await first)?.code).toBe('denied')
    fixture.auto.answer = 'reject'
    expect((await refusal(askFor(fixture, planOf(await storage(1, 22)))))?.code).toBe('denied')
    expect(fixture.sheets).toHaveLength(2)
  })

  it('lets the address go when a call ends before it starts sending, whatever ended it', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    watched(fixture)
    expect((await refusal(askFor(fixture, planOf([call()]))))?.code).toBe('invalid')
    const ended = await untilEnds(fixture, (await askFor(fixture, planOf(await storage(1)))).id)
    expect(ended.state).toBe('done')
    expect(fixture.sheets).toHaveLength(1)
  })

  it('covers a plan and a series together: whichever awaits the person\'s answer, the other is refused before any sheet', async () => {
    for (const planFirst of [true, false]) {
      const door = recordingDoor()
      const fixture = await walletFixture({ newPath: true, nonces: door })
      const plan = async (): Promise<SeriesProgress> => await askFor(fixture, planOf(await storage(1)))
      const series = async (): Promise<SeriesProgress> => await sendSeries(fixture, seriesOf([transfer()]), fixture.newTab(1))
      fixture.newTab(4)
      const [firstAsk, secondAsk] = planFirst ? [plan, series] : [series, plan]
      const first = refusal(firstAsk())
      const open = await nextSheet(fixture)
      const claimed = door.claims.length
      fixture.auto.answer = 'reject'
      const refused = await refusal(secondAsk())
      expect(refused?.code, planFirst ? 'a series beside a plan' : 'a plan beside a series').toBe('limit')
      expect(refused?.message).toBe(ADDRESS_AWAITS_WORDS)
      expect(isAddressHeld(refused)).toBe(true)
      expect(fixture.sheets).toHaveLength(1)
      expect(door.claims).toHaveLength(claimed)
      fixture.auto.answer = undefined
      open.answer('reject')
      expect((await first)?.code).toBe('denied')
      fixture.auto.answer = 'reject'
      expect((await refusal(secondAsk()))?.code, 'once the first was rejected').toBe('denied')
      expect(fixture.sheets).toHaveLength(2)
    }
  })
})

describe('the grant a plan is sent under', () => {
  it('stops at the next step when the person removes the grant of the caller (or removes the integration, which takes it), and says so', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const { sent, gate } = watched(fixture, { open: false })
    const progress = await askFor(fixture, planOf(await storage(1)))
    await settle()
    fixture.grant.remove()
    gate.open = true
    const ended = await untilEnds(fixture, progress.id)
    expect(ended.state).toBe('cancelled')
    expect(ended.steps.map((step) => step.state)).toEqual(['mined', 'skipped'])
    expect(ended.steps[1]).toMatchObject({ state: 'skipped', reason: 'revoked' })
    expect(sent).toHaveLength(1)
  })

  it('goes on to its end when the site\'s last page closes and takes a this-time grant with it: the person confirmed the whole plan', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.grant.give('this-time')
    const tab = fixture.newTab(4)
    const { sent, gate } = watched(fixture, { open: false })
    const progress = await askFor(fixture, planOf(await storage(1)))
    await settle()
    tab.alive = false
    fixture.grant.closeLastPage()
    gate.open = true
    const ended = await untilEnds(fixture, progress.id)
    expect(ended.state).toBe('done')
    expect(sent).toHaveLength(2)
  })

  it('sends nothing when the grant cannot be read at all', async () => {
    const fixture = await walletFixture({ newPath: true, grantUnread: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const { sent } = watched(fixture)
    const ended = await untilEnds(fixture, (await askFor(fixture, planOf(await storage(1)))).id)
    expect(ended.state).toBe('cancelled')
    expect(ended.steps.map((step) => step.state)).toEqual(['skipped', 'skipped'])
    expect(sent).toEqual([])
  })

  it('listens to the grant while the plan goes on and no longer once it is over, and listens to none for a plan that could not start', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const { gate } = watched(fixture, { open: false })
    const progress = await askFor(fixture, planOf(await storage(1)))
    expect(fixture.grant.listening()).toBe(1)
    gate.open = true
    await untilEnds(fixture, progress.id)
    for (let turn = 0; turn < 50 && fixture.grant.listening() > 0; turn += 1) await settle()
    expect(fixture.grant.listening()).toBe(0)
    const real = (await walletFixture({ newPath: true })).series as NonNullable<WalletFixture['series']>
    const refused = await walletFixture({ newPath: true, series: { ...real, start: () => { throw Object.assign(new Error('limit'), { code: 'limit' }) } } })
    refused.auto.answer = 'confirm'
    refused.newTab(4)
    expect(await codeOf(askFor(refused, planOf(await storage(1))))).toBe('limit')
    expect(refused.grant.listening()).toBe(0)
  })
})

describe('who may ask for a plan', () => {
  it('is any caller\'s that was given the group: the browser\'s own callers are denied it, and are denied an id they were never given', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const plan = planOf(await storage(1))
    for (const caller of [UNLISTED_INTERNAL, PAYMENTS_PRINCIPAL]) {
      for (const [fn, args] of [['sendPlan', [plan]], ['planStatus', ['a']], ['planCancel', ['a']]] as const) {
        expect(await codeOf(fixture.router.callInternal(caller, 'ETH_0_1', fn, [...args], { onBehalfOf: SITE, sender: 4 })), `${caller} ${fn}`).toBe('denied')
      }
    }
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})

describe('what the sheet of a plan shows, and when it is asked at all', () => {
  it('names the files and the nonces the plan will use, from the count the chain gave, and signs at exactly those', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const seen = fixture.reply.eth
    fixture.reply.eth = (fn, args) => fn === 'getTransactionCount' ? 7 : seen(fn, args)
    const { sent } = watched(fixture)
    await untilEnds(fixture, (await askFor(fixture, planOf(await storage(2)))).id)
    const facts = JSON.stringify(fixture.sheets[0]?.spec.facts)
    expect(facts).toContain('Store 2 files on EthFS with 4 transactions')
    expect(facts).toContain('site/f0.txt')
    expect(facts).toContain('Nonces')
    expect(facts).toContain('7 to 10')
    expect(sent.map(nonceOf)).toEqual([7, 8, 9, 10])
    expect(fixture.log.recent().map((entry) => [entry.principal, entry.outcome])).toEqual(Array.from({ length: 4 }, () => [INTEGRATION, 'signed']))
  })

  it('signs nothing when the sheet closes', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.newTab(4)
    fixture.auto.answer = 'cancelled'
    expect(await codeOf(askFor(fixture, planOf(await storage(1))))).toBe('closed')
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.series?.kept(OWNER)).toBe(0)
  })

  it('asks nowhere when no tab asked or the tab is not one', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const plan = planOf(await storage(1))
    expect(await codeOf(fixture.call('ETH_0_1', 'sendPlan', [plan], { caller: INTEGRATION, onBehalfOf: SITE }))).toBe('closed')
    expect(await codeOf(fixture.call('ETH_0_1', 'sendPlan', [plan], { caller: INTEGRATION, onBehalfOf: SITE, sender: 99 }))).toBe('closed')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})
