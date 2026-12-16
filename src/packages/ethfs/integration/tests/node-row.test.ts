import { describe, expect, it } from 'vitest'
import type { CodeHandle, IntegrationCallContext, IntegrationImplementation, OrivonUse } from '../../../../contracts/index.js'
import { encodeUpload } from '../../../../protocols/ethfs/encoding.js'
import { FILE_STORE_ADDRESS, SINGLETON_FACTORY } from '../../../../protocols/ethfs/file-store.js'
import { FakeChain } from '../../../../protocols/ethfs/tests/chain.test-helpers.js'
import type { PlannedTransaction } from '../../../../protocols/ethfs/write.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { createStandardRegistry } from '../../../../standards/registry.js'
import { ETHEREUM_CODE, PLAN_CODE } from '../declaration.js'
import { createEthfsNode } from '../node-row.js'
import { createMemoryStorage, createUploadKeep } from '../uploads.js'
import type { StorageLike } from '../uploads.js'

const registry = createStandardRegistry(OFFICIAL_MODULES)
const HEAD = 0x1a2b3c
const SITE = 'space-of-the-site'

/** An error made with one of the host's four constructors, carrying which one made it and the two texts it was given. */
interface Made extends Error {
  readonly kind: 'refusal' | 'limit' | 'unavailable' | 'unsent'
  readonly reason: string
  readonly words: string
}

const made = (kind: Made['kind'], reason: string, words: string): Made => Object.assign(new Error(reason === '' ? words : reason), { kind, reason, words })
const host = {
  refusal: (reason: string, words?: string) => made('refusal', reason, words ?? ''),
  limit: (reason: string, words?: string) => made('limit', reason, words ?? ''),
  unavailable: (words: string) => made('unavailable', '', words),
  unsent: (words: string) => made('unsent', '', words)
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const text = (value: Uint8Array): string => new TextDecoder().decode(value)
const upload = (content: string | Uint8Array, filename: string, options: { gzip?: boolean, type?: string } = {}): { filename: string, content: Uint8Array, metadata: Uint8Array } =>
  encodeUpload(typeof content === 'string' ? bytes(content) : content, filename, options)
/** Bytes that do not compress, the same for the same size. */
const noisy = (size: number): Uint8Array => new Uint8Array(size).map((_, i) => (i * 7919 + (i >> 8) * 31) % 251 + 1)

const thrown = async (promise: Promise<unknown>): Promise<Made> => {
  try {
    await promise
  } catch (error) {
    return error as Made
  }
  throw new Error('the call did not throw')
}
const kindOf = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { kind?: string }) => error.kind ?? String(error))
const coded = (code: string, message = code): Error => Object.assign(new Error(message), { code })

type PlanState = 'sending' | 'done' | 'failed' | 'cancelled' | 'stopping'

interface StepAnswer {
  readonly state: 'waiting' | 'sent' | 'mined' | 'failed' | 'skipped'
  readonly hash: string | null
  readonly block: number | null
  readonly cost: string | null
  readonly reason: string | null
  readonly check: string | null
  readonly error: string | null
}

interface Planned {
  readonly to: string
  readonly data: Uint8Array
  readonly gas: number
}

interface Held {
  readonly asker: string
  readonly chainId: number
  readonly planned: readonly Planned[]
  state: PlanState
  steps: StepAnswer[]
}

const stepAnswer = (state: StepAnswer['state'], over: Partial<StepAnswer> = {}): StepAnswer => ({ state, hash: null, block: null, cost: null, reason: null, check: null, error: null, ...over })
const hashOf = (count: number): string => `0x${count.toString(16).padStart(64, '0')}`

/**
 * The wallet's `plan` group as the browser hands it to the node: a plan is kept for the one that asked it and answered to that one alone, and what the wallet sends of it
 * happens when a test says so (`land`, `end`).
 */
class FakeWallet {
  /** The argument of each `sendPlan` the node made, as it was handed. */
  readonly requested: Array<{ readonly chainId: number, readonly steps: readonly Planned[] }> = []
  /** What `sendPlan` throws, in place of keeping the plan. */
  failure: Error | undefined
  /** What `sendPlan` answers, in place of the plan it keeps. */
  answer: unknown
  /** Runs when `sendPlan` is asked, before it answers. */
  beforeAnswer: (() => void) | undefined
  private readonly held = new Map<string, Held>()
  private counter = 0

  constructor (private readonly chain: FakeChain) {}

  handleFor (asker: string): CodeHandle {
    const mine = (id: unknown): Held | undefined => {
      const held = this.held.get(String(id))
      return held?.asker === asker ? held : undefined
    }
    return {
      code: PLAN_CODE,
      sendPlan: async (plan: unknown) => {
        const asked = plan as { readonly chainId: number, readonly steps: readonly Planned[] }
        this.requested.push(asked)
        this.beforeAnswer?.()
        if (this.failure !== undefined) throw this.failure
        if (this.answer !== undefined) return this.answer
        this.counter++
        const id = `plan-${String(this.counter)}`
        this.held.set(id, { asker, chainId: asked.chainId, planned: asked.steps.map((step) => ({ to: step.to, data: step.data, gas: step.gas })), state: 'sending', steps: asked.steps.map(() => stepAnswer('waiting')) })
        return this.progress(id)
      },
      planStatus: async (id: unknown) => mine(id) === undefined ? null : this.progress(String(id)),
      planCancel: async (id: unknown) => {
        const held = mine(id)
        if (held === undefined || held.state !== 'sending') return false
        held.state = 'cancelled'
        held.steps = held.steps.map(() => stepAnswer('skipped'))
        return true
      }
    } as unknown as CodeHandle
  }

  private progress (id: string): { readonly id: string, readonly state: PlanState, readonly chainId: number, readonly steps: readonly StepAnswer[] } {
    const held = this.held.get(id) as Held
    return { id, state: held.state, chainId: held.chainId, steps: held.steps.map((step) => ({ ...step })) }
  }

  /** The chain takes every transaction of the plan, and the plan ends done. */
  land (id: string): void {
    const held = this.held.get(id) as Held
    for (const step of held.planned) this.chain.execute({ to: step.to, data: step.data } as unknown as PlannedTransaction)
    held.steps = held.planned.map((_, at) => stepAnswer('mined', { hash: hashOf(at + 1), block: 100 + at }))
    held.state = 'done'
  }

  end (id: string, state: PlanState, steps: StepAnswer[]): void {
    const held = this.held.get(id) as Held
    held.state = state
    held.steps = steps
  }

  forget (id: string): void {
    this.held.delete(id)
  }
}

interface RigOptions {
  chainId?: number
  /** Milliseconds each read of the Ethereum node takes. */
  delayMs?: number
  /** Every read of the node fails. */
  down?: boolean
  /** The person has no Ethereum node set: the code is handed no handle. */
  noNode?: boolean
  /** No wallet answers a plan: the code is handed no handle. */
  noWallet?: boolean
  /** Asking for the wallet's code fails with this error. */
  planUseThrows?: Error
  storage?: StorageLike
}

/** What differs between two calls of the node: the space the browser keeps for the asker, how deep in a chain of integrations the call is, and when it is no longer wanted. */
interface Over {
  partition?: string
  depth?: number
  signal?: AbortSignal
}

function rig (options: RigOptions = {}) {
  const chain = new FakeChain()
  const wallet = new FakeWallet(chain)
  const storage = options.storage ?? createMemoryStorage()
  const logs: string[] = []
  const opened: Array<{ readonly tag: string, readonly code: string, readonly proof: string | undefined }> = []
  const reads: Array<{ readonly fn: string, readonly args: readonly unknown[] }> = []
  const reader = chain.reader()
  let inFlight = 0
  let maxInFlight = 0

  /** One read of the person's Ethereum node, answered as a handle asked for with proof answers it. */
  async function answer (fn: string, args: readonly unknown[]): Promise<{ readonly value: unknown, readonly proven: boolean }> {
    reads.push({ fn, args })
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    try {
      if (options.delayMs !== undefined) await new Promise((resolve) => setTimeout(resolve, options.delayMs))
      if (options.down === true) throw coded('unavailable', 'down')
      switch (fn) {
        case 'chainId': return { value: options.chainId ?? 1, proven: false }
        case 'blockNumber': return { value: HEAD, proven: false }
        case 'call': {
          const reply = await reader.call(args[0] as { to: string, data: Uint8Array })
          return { value: { data: reply.data, revert: reply.revert ?? null, offchainLookup: null }, proven: false }
        }
        case 'getCode': return { value: await reader.getCode(args[0] as string), proven: false }
        case 'getStorageAt': return { value: await reader.getStorageAt(args[0] as string, args[1] as string), proven: false }
        default: throw new Error(`unexpected ${fn}`)
      }
    } finally {
      inFlight--
    }
  }

  const readHandle = {
    code: ETHEREUM_CODE,
    chainId: async () => await answer('chainId', []),
    blockNumber: async () => await answer('blockNumber', []),
    call: async (...args: unknown[]) => await answer('call', args),
    getCode: async (...args: unknown[]) => await answer('getCode', args),
    getStorageAt: async (...args: unknown[]) => await answer('getStorageAt', args)
  } as unknown as CodeHandle

  /** `context.use` of a call: what it opens is filed under `tag`, and the wallet answers a plan to that tag alone. */
  const useOf = (tag: string): OrivonUse => (async (code: string, given?: { readonly proof?: string }) => {
    opened.push({ tag, code, proof: given?.proof })
    if (code === ETHEREUM_CODE) return options.noNode === true ? null : readHandle
    if (code === PLAN_CODE) {
      if (options.planUseThrows !== undefined) throw options.planUseThrows
      return options.noWallet === true ? null : wallet.handleFor(tag)
    }
    throw new Error(`unexpected ${code}`)
  }) as unknown as OrivonUse

  const makeNode = (): IntegrationImplementation => createEthfsNode(host, { keep: createUploadKeep(storage), log: (line) => { logs.push(line) } })
  let node = makeNode()

  async function ask (over: Over, fn: string, args: readonly unknown[]): Promise<any> {
    const tag = over.partition ?? SITE
    const context: IntegrationCallContext = { depth: over.depth ?? 1, deadlineAt: Infinity, signal: over.signal ?? new AbortController().signal, use: useOf(tag), progress: () => {}, prove: () => {}, partition: tag }
    return await (node[fn] as NonNullable<IntegrationImplementation[string]>)(context, ...args)
  }

  return {
    chain,
    wallet,
    storage,
    logs,
    opened,
    reads,
    node: () => node,
    call: async (fn: string, ...args: unknown[]): Promise<any> => await ask({}, fn, args),
    as: (over: Over) => async (fn: string, ...args: unknown[]): Promise<any> => await ask(over, fn, args),
    /** The page sleeps and wakes: a new node over the same storage, and the same wallet. */
    restart: (): void => { node = makeNode() },
    maxInFlight: () => maxInFlight,
    planOpens: () => opened.filter((each) => each.code === PLAN_CODE).length
  }
}

describe('ETHFS_0_1 reads', () => {
  it('answers each function of the module and no other', () => {
    const { node } = rig()
    expect(Object.keys(node()).sort()).toEqual([...registry.functionsFor('ETHFS_0_1')].sort())
  })

  it('answers whether a file exists and the address of it, from the FileStore of the Ethereum node the person has', async () => {
    const { call, chain, opened } = rig()
    const pointer = chain.addText('snake.svg', upload('<svg/>', 'snake.svg').content)
    expect(await call('fileExists', 'snake.svg')).toBe(true)
    expect(await call('pointerOf', 'snake.svg')).toBe(pointer)
    expect(await call('fileExists', 'nothing.svg')).toBe(false)
    expect(await call('pointerOf', 'nothing.svg')).toBeNull()
    expect(registry.checkResult('ETHFS_0_1', 'pointerOf', pointer).ok).toBe(true)
    expect(registry.checkResult('ETHFS_0_1', 'fileExists', true).ok).toBe(true)
    expect(opened.length).toBe(4)
    expect(opened.every((each) => each.code === ETHEREUM_CODE && each.proof === 'with')).toBe(true)
  })

  it('reads a file by name, undoing the uploader\'s wrapping, and by pointer or eth:// address, as it is kept', async () => {
    const { call, chain } = rig()
    const page = upload('<h1>hi</h1>', 'a/page.html')
    const pointer = chain.addText('a/page.html', page.content)
    expect(text(await call('readFile', 'a/page.html'))).toBe('<h1>hi</h1>')
    expect(await call('readFile', 'a/page.html', 'stored')).toEqual(page.content)
    expect(await call('readFile', pointer)).toEqual(page.content)
    expect(await call('readFile', `eth://${pointer}`)).toEqual(page.content)
    expect(text(await call('readFile', pointer, 'base64'))).toBe('<h1>hi</h1>')
    expect(text(await call('readFile', `eth://${pointer}`, 'uploader'))).toBe('<h1>hi</h1>')
    expect(registry.checkResult('ETHFS_0_1', 'readFile', await call('readFile', 'a/page.html')).ok).toBe(true)
  })

  it('undoes gzip for a name ending in .gz, as the uploader writes it', async () => {
    const { call, chain } = rig()
    const zipped = upload('compress me, compress me, compress me', 'app.js', { gzip: true })
    chain.addText(zipped.filename, zipped.content)
    expect(zipped.filename).toBe('app.js.gz')
    expect(text(await call('readFile', 'app.js.gz'))).toBe('compress me, compress me, compress me')
  })

  it('refuses a file whose base64 undone is more than a call answers as a limit, as stored and gunzipped files already are', async () => {
    const { call, chain, logs } = rig()
    const big = new Uint8Array(4_500_000).map((_, i) => (i * 7919 + (i >> 8) * 31) % 251 + 1)
    const stored = upload(big, 'big.bin')
    expect(stored.content.length).toBe(6_000_000)
    chain.addText('big.bin', stored.content)
    expect(await kindOf(call('readFile', 'big.bin'))).toBe('limit')
    expect(await kindOf(call('readFile', 'big.bin', 'base64'))).toBe('limit')
    const bare = await thrown(call('readFile', 'big.bin', 'stored'))
    expect(bare.kind).toBe('limit')
    expect(bare.reason).toContain('more than a call answers')
    expect(bare.words).toBe(bare.reason)
    expect(logs.filter((line) => line.includes('refused as limit (too-large)'))).toHaveLength(3)
    const fits = upload(big.subarray(0, 3_000_000), 'fits.bin')
    chain.addText('fits.bin', fits.content)
    expect((await call('readFile', 'fits.bin')).length).toBe(3_000_000)
  }, 60_000)

  it('refuses a name no file holds, a malformed name or address, and a file of another wrapping than it is read as, as a refusal', async () => {
    const { call, chain, reads, logs } = rig()
    chain.addText('plain.txt', bytes('not base64 at all!'))
    const missing = await thrown(call('readFile', 'missing.txt'))
    expect(missing.kind).toBe('refusal')
    expect(missing.reason).toBe(missing.words)
    expect(await kindOf(call('readFile', ''))).toBe('refusal')
    expect(await kindOf(call('readFile', 'eth://0x1234'))).toBe('refusal')
    expect(await kindOf(call('fileExists', 'a\u0000b'))).toBe('refusal')
    expect(await kindOf(call('readFile', 'plain.txt'))).toBe('refusal')
    expect(logs.some((line) => line.includes('readFile refused as invalid (not-found)'))).toBe(true)
    expect(logs.some((line) => line.includes('bad-encoding'))).toBe(true)
    // The malformed ones are refused before the network is asked.
    expect(reads.filter((each) => each.fn === 'call' || each.fn === 'getStorageAt').length).toBeLessThanOrEqual(2)
  })

  it('refuses a node that answers bytes which do not hash to the address as a node that could not answer, and says so in the log', async () => {
    const { call, chain, logs } = rig()
    const pointer = chain.addText('lie.txt', upload('truth', 'lie.txt').content)
    chain.codes.set(pointer, new Uint8Array([0, 1, 2, 3]))
    const lie = await thrown(call('readFile', 'lie.txt'))
    expect(lie.kind).toBe('unavailable')
    expect(logs.some((line) => line.includes('readFile refused as unavailable (mismatch)'))).toBe(true)
  })

  it('says plainly that a chain has no EthFS, for Hoodi, before it reads or plans anything', async () => {
    const { call, reads, logs, planOpens } = rig({ chainId: 560048 })
    const read = await thrown(call('readFile', 'snake.svg'))
    expect(read.kind).toBe('refusal')
    expect(read.reason).toContain('Hoodi')
    expect(read.reason).toContain('has no EthFS')
    expect(await kindOf(call('fileExists', 'snake.svg'))).toBe('refusal')
    expect(await kindOf(call('uploadFile', 'a.txt', new Uint8Array([1])))).toBe('refusal')
    expect(logs[0]).toContain('Hoodi')
    expect(logs[0]).toContain('has no EthFS')
    expect(reads.every((each) => each.fn === 'blockNumber' || each.fn === 'chainId')).toBe(true)
    expect(planOpens()).toBe(0)
  })

  it('reads through the use of the call it answers, so each call is filed under its own asker', async () => {
    const { call, as, chain, opened } = rig()
    chain.addText('a.txt', upload('a', 'a.txt').content)
    await call('readFile', 'a.txt')
    const before = opened.length
    expect(before).toBeGreaterThan(0)
    expect(new Set(opened.map((each) => each.tag))).toEqual(new Set([SITE]))
    await as({ partition: 'another-space' })('readFile', 'a.txt')
    expect(new Set(opened.slice(before).map((each) => each.tag))).toEqual(new Set(['another-space']))
  })

  it('answers a read made inside another integration\'s call on the use that call was handed', async () => {
    const { as, chain, opened } = rig()
    chain.addText('a.txt', upload('a', 'a.txt').content)
    expect(text(await as({ depth: 2, partition: 'space-of-the-pair' })('readFile', 'a.txt'))).toBe('a')
    expect(opened.length).toBeGreaterThan(0)
    expect(new Set(opened.map((each) => each.tag))).toEqual(new Set(['space-of-the-pair']))
  })

  it('holds the calls to the Ethereum node to a dozen at once, however many chunks a file has', async () => {
    const rigged = rig({ delayMs: 2 })
    const big = new Uint8Array(24_575 * 40).map((_, i) => (i * 7) % 250 + 1)
    rigged.chain.addText('big.bin', upload(big, 'big.bin').content)
    expect((await rigged.call('readFile', 'big.bin')).length).toBe(big.length)
    expect(rigged.maxInFlight()).toBeLessThanOrEqual(12)
    expect(rigged.maxInFlight()).toBeGreaterThan(1)
  })

  it('answers unavailable, and says it could not read Ethereum, when the person has no node set or every one is down', async () => {
    const none = rig({ noNode: true })
    expect(await kindOf(none.call('fileExists', 'a'))).toBe('unavailable')
    expect(none.logs).toEqual(['ethfs: fileExists could not read Ethereum'])
    const down = rig({ down: true })
    const error = await thrown(down.call('readFile', 'a.txt'))
    expect(error.kind).toBe('unavailable')
    expect(error.words).toBe('no Ethereum node could answer')
    expect(down.logs).toEqual(['ethfs: readFile could not read Ethereum'])
  })

  it('lets an abort of the call through as it is, and says nothing of it in the log', async () => {
    const { as, logs } = rig({ down: true })
    const controller = new AbortController()
    controller.abort()
    const error = await thrown(as({ signal: controller.signal })('fileExists', 'a.txt'))
    expect(error.name).toBe('EthereumUnavailable')
    expect(error).not.toHaveProperty('kind')
    expect(logs).toEqual([])
  })

  it('answers unavailable, and names the code in the log, for a failure it does not know', async () => {
    const { call, logs } = rig({ planUseThrows: coded('timeout', 'the wallet page is gone') })
    const error = await thrown(call('uploadStatus', 'a-plan-of-this-space'))
    expect(error.kind).toBe('unavailable')
    expect(error.words).toBe('the call failed')
    expect(logs).toEqual(['ethfs: uploadStatus failed as timeout'])
  })
})

describe('ETHFS_0_1 uploads', () => {
  it('plans, asks the wallet once for the whole plan with the transactions and their gas alone, answers its progress, and reads the file back once it is sent', async () => {
    const { call, wallet, opened, planOpens } = rig()
    const progress = await call('uploadFile', 'site/hello.txt', bytes('hello'), { type: 'text/plain' })
    expect(registry.checkResult('ETHFS_0_1', 'uploadFile', progress).ok).toBe(true)
    expect(progress.state).toBe('sending')
    expect(progress.chainId).toBe(1)
    expect(progress.steps.map((step: { kind: string }) => step.kind)).toEqual(['chunk', 'file'])
    expect(progress.steps.map((step: { state: string }) => step.state)).toEqual(['waiting', 'waiting'])
    expect(progress.files).toHaveLength(1)
    expect(progress.files[0]).toMatchObject({ filename: 'site/hello.txt', published: 'new' })
    expect(progress.files[0].url).toBe(`eth://${progress.files[0].pointer}`)

    expect(wallet.requested).toHaveLength(1)
    const plan = wallet.requested[0]
    expect(Object.keys(plan as object).sort()).toEqual(['chainId', 'steps'])
    expect(plan?.chainId).toBe(1)
    expect(plan?.steps.map((step) => step.to)).toEqual([SINGLETON_FACTORY, FILE_STORE_ADDRESS])
    for (const step of plan?.steps ?? []) expect(Object.keys(step).sort()).toEqual(['data', 'gas', 'to'])
    expect(registry.checkCall('ETH_0_1', 'sendPlan', [plan]).ok).toBe(true)
    expect(planOpens()).toBe(1)
    expect(new Set(opened.map((each) => each.code))).toEqual(new Set([ETHEREUM_CODE, PLAN_CODE]))
    expect(opened.find((each) => each.code === PLAN_CODE)?.proof).toBeUndefined()

    wallet.land(progress.id)
    const done = await call('uploadStatus', progress.id)
    expect(registry.checkResult('ETHFS_0_1', 'uploadStatus', done).ok).toBe(true)
    expect(done.state).toBe('done')
    expect(done.steps.map((step: { state: string }) => step.state)).toEqual(['mined', 'mined'])
    expect(done.steps.every((step: { hash: string | null }) => typeof step.hash === 'string')).toBe(true)
    expect(done.files).toEqual(progress.files)
    expect(text(await call('readFile', 'site/hello.txt'))).toBe('hello')
  })

  it('stores a folder of two files with a manifest each, in one plan, and reads it back', async () => {
    const { call, wallet } = rig()
    const progress = await call('uploadFolder', 'site', [
      { path: 'index.html', bytes: bytes('<h1>hi</h1>'), type: 'text/html' },
      { path: 'css/app.css', bytes: bytes('body{}'), type: 'text/css' }
    ])
    expect(registry.checkResult('ETHFS_0_1', 'uploadFolder', progress).ok).toBe(true)
    expect(wallet.requested).toHaveLength(1)
    expect(registry.checkCall('ETH_0_1', 'sendPlan', [wallet.requested[0]]).ok).toBe(true)
    expect(progress.state).toBe('sending')
    expect(progress.steps.filter((step: { kind: string }) => step.kind === 'manifest')).toHaveLength(2)
    expect(progress.files.map((file: { filename: string }) => file.filename)).toEqual(['site/index.html', 'site/css/app.css', 'site/css/.ethfs-folder.json', 'site/.ethfs-folder.json'])
    wallet.land(progress.id)
    const done = await call('uploadStatus', progress.id)
    expect(done.state).toBe('done')
    const root = JSON.parse(text(await call('readFile', 'site/.ethfs-folder.json'))) as { entries: Array<{ name: string, type: string, pointer: string }> }
    expect(root.entries.map((entry) => `${entry.name}:${entry.type}`)).toEqual(['css:folder', 'index.html:file'])
    const css = JSON.parse(text(await call('readFile', root.entries[0]?.pointer, 'base64'))) as { entries: Array<{ name: string, pointer: string }> }
    expect(css.entries.map((entry) => entry.name)).toEqual(['app.css'])
    expect(text(await call('readFile', 'site/css/app.css'))).toBe('body{}')
  })

  it('sends nothing, and asks the wallet nothing, for what the chain already holds, and answers its status itself', async () => {
    const { call, wallet, planOpens } = rig()
    const first = await call('uploadFile', 'same.txt', bytes('same'))
    wallet.land(first.id)
    const asked = wallet.requested.length
    const opens = planOpens()
    const again = await call('uploadFile', 'same.txt', bytes('same'))
    expect(registry.checkResult('ETHFS_0_1', 'uploadFile', again).ok).toBe(true)
    expect(again.state).toBe('nothing-to-send')
    expect(again.chainId).toBe(1)
    expect(again.steps).toEqual([])
    expect(again.files[0].published).toBe('already')
    expect(wallet.requested).toHaveLength(asked)
    expect(planOpens()).toBe(opens)
    expect(await call('uploadStatus', again.id)).toEqual(again)
    expect(await call('uploadCancel', again.id)).toBe(false)
    expect(planOpens()).toBe(opens)
  })

  it('refuses a name another file holds, plainly in the log and as a refusal to the page', async () => {
    const { call, chain, logs, wallet } = rig()
    chain.addText('taken.txt', upload('first', 'taken.txt').content)
    const error = await thrown(call('uploadFile', 'taken.txt', bytes('second')))
    expect(error.kind).toBe('refusal')
    expect(error.reason).toContain('already holds another file')
    expect(logs.some((line) => line.includes('(taken)') && line.includes('already holds another file'))).toBe(true)
    expect(wallet.requested).toEqual([])
  })

  it('refuses a plan that carries more than one confirmation holds, before the wallet is asked, and calls a single file too large and not a matter of parts', async () => {
    const { call, logs, wallet, planOpens } = rig()
    const error = await thrown(call('uploadFile', 'big.bin', new Uint8Array(800_000).map((_, i) => (i * 13) % 250 + 1)))
    expect(error.kind).toBe('limit')
    expect(wallet.requested).toEqual([])
    expect(planOpens()).toBe(0)
    expect(error.reason).toContain('this file is too large to store here')
    expect(error.reason).toContain('about 700,000 bytes')
    expect(error.reason).not.toContain('in parts')
    expect(error.words).toBe(error.reason)
    const line = logs.find((each) => each.includes('refused as limit')) ?? ''
    expect(line).toContain('this file is too large to store here')
    expect(line).toContain('about 700,000 bytes')
    expect(line).not.toContain('in parts')
  })

  it('stores a file of 700,000 bytes that does not compress, and refuses one of 720,000, so the figure it states is the real one', async () => {
    const fits = rig()
    const progress = await fits.call('uploadFile', 'fits.bin', noisy(700_000))
    expect(progress.state).toBe('sending')
    expect(fits.wallet.requested).toHaveLength(1)
    const over = rig()
    expect(await kindOf(over.call('uploadFile', 'over.bin', noisy(720_000)))).toBe('limit')
    expect(over.wallet.requested).toEqual([])
  })

  it('tells a folder that is too large to store the files in parts', async () => {
    const { call, logs, wallet } = rig()
    const files = [0, 1].map((n) => ({ path: `f${String(n)}.bin`, bytes: new Uint8Array(400_000).map((_, i) => (i * 13 + n) % 250 + 1) }))
    const error = await thrown(call('uploadFolder', 'site', files))
    expect(error.kind).toBe('limit')
    expect(error.reason).toContain('store the files in parts')
    expect(logs.find((each) => each.includes('refused as limit'))).toContain('store the files in parts')
    expect(wallet.requested).toEqual([])
  })

  it('stores a name ending in .gz only when asked to gzip it, and refuses it plainly otherwise', async () => {
    const { call, wallet, logs } = rig()
    const tarball = await thrown(call('uploadFile', 'backup.tar.gz', new Uint8Array([0x1f, 0x8b, 8, 0, 0])))
    expect(tarball.kind).toBe('refusal')
    expect(await kindOf(call('uploadFile', 'notes.gz', bytes('plain text'), { gzip: false }))).toBe('refusal')
    expect(tarball.reason).toContain('ends in .gz')
    expect(tarball.reason).toContain('pick another name')
    const line = logs.find((each) => each.includes('refused as invalid (bad-name)')) ?? ''
    expect(line).toContain('ends in .gz')
    expect(line).toContain('pick another name')
    expect(line).toContain('gzip')
    expect(wallet.requested).toEqual([])
    const zipped = await call('uploadFile', 'notes.gz', bytes('plain text, plain text, plain text'), { gzip: true })
    expect(zipped.files[0].filename).toBe('notes.gz.gz')
    wallet.land(zipped.id)
    expect(text(await call('readFile', 'notes.gz.gz'))).toBe('plain text, plain text, plain text')
    const named = await call('uploadFile', 'backup.tgz', new Uint8Array([0x1f, 0x8b, 8, 0, 0]))
    wallet.land(named.id)
    expect(Array.from(await call('readFile', 'backup.tgz'))).toEqual([0x1f, 0x8b, 8, 0, 0])
  })

  it('refuses a folder with a path ending in .gz, which it would store without compression, before any plan', async () => {
    const { call, wallet, opened, logs } = rig()
    const error = await thrown(call('uploadFolder', 'site', [{ path: 'index.html', bytes: bytes('<h1/>') }, { path: 'data/app.js.gz', bytes: new Uint8Array([0x1f, 0x8b]) }]))
    expect(error.kind).toBe('refusal')
    expect(error.reason).toContain('data/app.js.gz ends in .gz')
    expect(logs.find((each) => each.includes('bad-name'))).toContain('data/app.js.gz ends in .gz')
    expect(wallet.requested).toEqual([])
    expect(opened).toEqual([])
  })

  it('refuses an integration that stores for a site, before any read or plan, and says so in the log', async () => {
    const { as, wallet, opened, logs } = rig()
    const nested = as({ depth: 2, partition: 'space-of-the-pair' })
    const file = await thrown(nested('uploadFile', 'a.txt', new Uint8Array([1])))
    expect(file.kind).toBe('refusal')
    expect(file.reason).toBe('an integration cannot store files on a site\'s behalf')
    expect(await kindOf(nested('uploadFolder', 'site', [{ path: 'site/a.txt', bytes: new Uint8Array([1]) }]))).toBe('refusal')
    expect(opened).toEqual([])
    expect(wallet.requested).toEqual([])
    expect(logs.join('\n')).toContain('refused')
  })
})

describe('a plan the wallet does not take', () => {
  it('passes on the limit of an account that has a plan in the way as a limit, with the wallet\'s words in the log', async () => {
    const { call, wallet, storage, logs } = rig()
    wallet.failure = coded('limit', 'an earlier transaction of this address has not ended')
    const error = await thrown(call('uploadFile', 'a.txt', bytes('a')))
    expect(error.kind).toBe('limit')
    expect(error.reason).toBe('an earlier transaction of this address has not ended')
    expect(error.words).toContain('try again once it has')
    expect(storage.length).toBe(0)
    expect(logs.some((line) => line.includes('plan was not taken (limit)') && line.includes('an earlier transaction of this address has not ended'))).toBe(true)
  })

  it('answers a sheet that was closed as unsent, and keeps nothing', async () => {
    const { call, wallet, storage, logs } = rig()
    wallet.failure = coded('closed', 'no')
    const error = await thrown(call('uploadFile', 'no.txt', bytes('no')))
    expect(error.kind).toBe('unsent')
    expect(error.words).toBe('you did not confirm it, so nothing was signed or sent')
    expect(storage.length).toBe(0)
    expect(logs.some((line) => line.includes('plan was not taken (closed)'))).toBe(true)
  })

  it('answers a person who did not confirm with the upload cancelled and every step skipped, which its status answers too, and signs and sends nothing', async () => {
    const { call, wallet, storage, logs, restart, as, opened } = rig()
    wallet.failure = coded('denied', 'no')
    const progress = await call('uploadFolder', 'site', [{ path: 'index.html', bytes: bytes('<h1>hi</h1>'), type: 'text/html' }])
    expect(registry.checkResult('ETHFS_0_1', 'uploadFolder', progress).ok).toBe(true)
    expect(progress).toMatchObject({ state: 'cancelled', chainId: 1 })
    expect(progress.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(progress.files.map((file: { filename: string }) => file.filename)).toEqual(['site/index.html', 'site/.ethfs-folder.json'])
    expect(progress.steps.length).toBeGreaterThan(1)
    expect(progress.steps.every((step: { state: string, hash: unknown, error: unknown }) => step.state === 'skipped' && step.hash === null && step.error === null)).toBe(true)
    expect(wallet.requested).toHaveLength(1)
    expect(storage.length).toBe(1)
    expect(logs.some((line) => line.includes('plan was not taken (denied)'))).toBe(true)
    // The record is the whole answer, after the page slept as well: the wallet holds no plan of it.
    const before = opened.length
    const status = await call('uploadStatus', progress.id)
    expect(registry.checkResult('ETHFS_0_1', 'uploadStatus', status).ok).toBe(true)
    expect(status).toEqual(progress)
    restart()
    expect(await call('uploadStatus', progress.id)).toEqual(progress)
    expect(await call('uploadCancel', progress.id)).toBe(false)
    expect(opened).toHaveLength(before)
    // Another space is told what it is told of an id it never started.
    expect(await kindOf(as({ partition: 'space-of-another-site' })('uploadStatus', progress.id))).toBe('refusal')
  })

  it('answers a wallet that did not answer in time as unavailable, since the upload may have started', async () => {
    const { call, wallet } = rig()
    wallet.failure = coded('timeout')
    const error = await thrown(call('uploadFile', 'a.txt', bytes('a')))
    expect(error.kind).toBe('unavailable')
    expect(error.words).toContain('may or may not have started')
  })

  it('answers any other refusal of the wallet as unsent, with or without a code', async () => {
    const { call, wallet, storage, logs } = rig()
    wallet.failure = coded('unavailable')
    const refused = await thrown(call('uploadFile', 'a.txt', bytes('a')))
    expect(refused.kind).toBe('unsent')
    expect(refused.words).toBe('your wallet could not sign the plan, so nothing was sent')
    wallet.failure = new Error('the wallet broke')
    expect(await kindOf(call('uploadFolder', 'site', [{ path: 'a.txt', bytes: bytes('a') }]))).toBe('unsent')
    expect(logs.some((line) => line.includes('plan was not taken (unavailable)'))).toBe(true)
    expect(logs.some((line) => line.includes('plan was not taken (no code): the wallet broke'))).toBe(true)
    expect(storage.length).toBe(0)
  })

  it('answers unavailable, and keeps nothing, for an answer in a form it does not know', async () => {
    const { call, wallet, storage } = rig()
    for (const answer of [{ id: 7, state: 'sending', chainId: 1, steps: [] }, { id: 'p1' }, 'sent', null]) {
      wallet.answer = answer
      const error = await thrown(call('uploadFile', 'a.txt', bytes('a')))
      expect(error.kind).toBe('unavailable')
      expect(error.words).toContain('in a form this node does not know')
    }
    expect(storage.length).toBe(0)
  })

  it('lets an abort of the call through as it is, without a word of the wallet\'s', async () => {
    const { as, wallet, logs } = rig()
    const controller = new AbortController()
    wallet.failure = coded('closed')
    wallet.beforeAnswer = () => { controller.abort() }
    const error = await thrown(as({ signal: controller.signal })('uploadFile', 'a.txt', bytes('a')))
    expect(error).toMatchObject({ code: 'closed' })
    expect(error).not.toHaveProperty('kind')
    expect(logs.some((line) => line.includes('plan was not taken'))).toBe(false)
  })

  it('answers unsent when no wallet answers a plan, and no Ethereum node could be asked for a write', async () => {
    const noWallet = rig({ noWallet: true })
    const error = await thrown(noWallet.call('uploadFile', 'a.txt', bytes('a')))
    expect(error.kind).toBe('unsent')
    expect(noWallet.wallet.requested).toEqual([])
    const noNode = rig({ noNode: true })
    expect(await kindOf(noNode.call('uploadFile', 'a.txt', bytes('a')))).toBe('unsent')
    expect(noNode.planOpens()).toBe(0)
  })
})

describe('the status and the cancel of an upload', () => {
  it('answers the wallet\'s state of each step beside the files and the kind of each step the node kept', async () => {
    const { call, wallet } = rig()
    const started = await call('uploadFile', 'a.txt', bytes('a'))
    expect(await call('uploadStatus', started.id)).toEqual(started)
    wallet.end(started.id, 'failed', [stepAnswer('mined', { hash: hashOf(1), block: 100 }), stepAnswer('failed', { hash: hashOf(2), error: 'the transaction was mined and reverted' })])
    const failed = await call('uploadStatus', started.id)
    expect(registry.checkResult('ETHFS_0_1', 'uploadStatus', failed).ok).toBe(true)
    expect(failed.state).toBe('failed')
    expect(failed.chainId).toBe(1)
    expect(failed.files).toEqual(started.files)
    expect(failed.steps).toEqual([
      { kind: 'chunk', pointer: started.steps[0].pointer, hash: hashOf(1), state: 'mined', error: null },
      { kind: 'file', pointer: started.steps[1].pointer, hash: hashOf(2), state: 'failed', error: 'the transaction was mined and reverted' }
    ])
    wallet.end(started.id, 'stopping', [stepAnswer('sent', { hash: hashOf(1) }), stepAnswer('skipped')])
    const stopping = await call('uploadStatus', started.id)
    expect(registry.checkResult('ETHFS_0_1', 'uploadStatus', stopping).ok).toBe(true)
    expect(stopping.state).toBe('stopping')
    expect(stopping.steps.map((step: { state: string }) => step.state)).toEqual(['sent', 'skipped'])
  })

  it('cancels through the wallet and passes its answer on, once', async () => {
    const { call } = rig()
    const started = await call('uploadFile', 'a.txt', bytes('a'))
    expect(await call('uploadCancel', started.id)).toBe(true)
    expect(registry.checkResult('ETHFS_0_1', 'uploadCancel', true).ok).toBe(true)
    const status = await call('uploadStatus', started.id)
    expect(status.state).toBe('cancelled')
    expect(status.steps.map((step: { state: string }) => step.state)).toEqual(['skipped', 'skipped'])
    expect(registry.checkResult('ETHFS_0_1', 'uploadStatus', status).ok).toBe(true)
    expect(await call('uploadCancel', started.id)).toBe(false)
  })

  it('answers an id no one holds, and an id another space started, as a refusal', async () => {
    const { call, as, logs, storage } = rig()
    const started = await call('uploadFile', 'a.txt', bytes('a'))
    const other = as({ partition: 'space-of-another-site' })
    const status = await thrown(other('uploadStatus', started.id))
    expect(status.kind).toBe('refusal')
    expect(status.reason).toBe('no upload has this id')
    expect(await kindOf(other('uploadCancel', started.id))).toBe('refusal')
    expect(await kindOf(call('uploadStatus', 'no-such-id'))).toBe('refusal')
    expect(await kindOf(call('uploadCancel', 'no-such-id'))).toBe('refusal')
    expect(logs.some((line) => line.includes('uploadStatus refused as invalid (not-found)'))).toBe(true)
    expect(logs.some((line) => line.includes('uploadCancel refused as invalid (not-found)'))).toBe(true)
    // Only the owner's own record goes when the wallet does not know the id: the other space's two calls forgot nothing of the owner's.
    expect(storage.length).toBe(1)
    expect((await call('uploadStatus', started.id)).files).toEqual(started.files)
    expect(await call('uploadCancel', started.id)).toBe(true)
  })

  it('refuses an integration inside a site\'s chain the status and the cancel of the site\'s upload, before the wallet is asked', async () => {
    const { call, as, opened, wallet, logs } = rig()
    const started = await call('uploadFile', 'a.txt', bytes('a'))
    const planOpens = (): number => opened.filter((each) => each.code === PLAN_CODE).length
    const before = planOpens()
    const nested = as({ depth: 2, partition: SITE })
    for (const fn of ['uploadStatus', 'uploadCancel']) {
      const error = await thrown(nested(fn, started.id))
      expect(error.kind, fn).toBe('refusal')
      expect(error.reason, fn).toBe('an integration cannot read or stop a site\'s uploads')
    }
    expect(planOpens()).toBe(before)
    expect(logs.filter((line) => line.includes('asked to read or stop a site\'s uploads; refused'))).toHaveLength(2)
    // The site's own upload is as it was: still sending, and the site stops it itself.
    expect((await call('uploadStatus', started.id)).state).toBe('sending')
    expect(wallet.requested).toHaveLength(1)
    expect(await call('uploadCancel', started.id)).toBe(true)
  })

  it('forgets the files of an upload once the wallet no longer knows it, and answers it as a refusal', async () => {
    const { call, wallet, storage } = rig()
    const started = await call('uploadFile', 'a.txt', bytes('a'))
    expect(storage.length).toBe(1)
    wallet.forget(started.id)
    expect(await kindOf(call('uploadStatus', started.id))).toBe('refusal')
    expect(storage.length).toBe(0)
    const second = await call('uploadFile', 'b.txt', bytes('b'))
    wallet.forget(second.id)
    expect(await kindOf(call('uploadCancel', second.id))).toBe('refusal')
    expect(storage.length).toBe(0)
  })

  it('still names the files and the kind of each step after the page slept', async () => {
    const { call, restart, wallet } = rig()
    const progress = await call('uploadFolder', 'site', [{ path: 'index.html', bytes: bytes('<h1>hi</h1>'), type: 'text/html' }])
    restart()
    wallet.land(progress.id)
    const status = await call('uploadStatus', progress.id)
    expect(status.state).toBe('done')
    expect(status.files).toEqual(progress.files)
    expect(status.steps.map((step: { kind: string }) => step.kind)).toEqual(progress.steps.map((step: { kind: string }) => step.kind))
    expect(status.steps.map((step: { pointer: string }) => step.pointer)).toEqual(progress.steps.map((step: { pointer: string }) => step.pointer))
    expect(registry.checkResult('ETHFS_0_1', 'uploadStatus', status).ok).toBe(true)
  })

  it('answers an upload, and later its status from the wallet\'s own steps, when the page\'s storage is full', async () => {
    const full: StorageLike = { length: 0, key: () => null, getItem: () => null, setItem: () => { throw new Error('the quota is exceeded') }, removeItem: () => {} }
    const { call } = rig({ storage: full })
    const progress = await call('uploadFile', 'a.txt', bytes('a'))
    expect(progress.state).toBe('sending')
    expect(progress.files).toHaveLength(1)
    const status = await call('uploadStatus', progress.id)
    expect(registry.checkResult('ETHFS_0_1', 'uploadStatus', status).ok).toBe(true)
    expect(status.state).toBe('sending')
    expect(status.files).toEqual([])
    expect(status.steps).toHaveLength(progress.steps.length)
  })
})
