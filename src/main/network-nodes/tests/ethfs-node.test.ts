import { describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { ETHFS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { encodeUpload } from '../../../protocols/ethfs/encoding.js'
import { FILE_STORE_ADDRESS, SINGLETON_FACTORY } from '../../../protocols/ethfs/file-store.js'
import { FakeChain } from '../../../protocols/ethfs/tests/chain.test-helpers.js'
import type { PlannedTransaction } from '../../../protocols/ethfs/write.js'
import type { ProviderContext, ServedParties, StandardRouter } from '../../standards/standard-router.js'
import { ETHFS_NODE_ID, networkNodeRows } from '../builtins.js'
import { ETHFS_PROVIDER_ID, createEthfsProvider } from '../ethfs-node.js'
import type { EthfsNodeDeps } from '../ethfs-node.js'

const SITE = 'https://bisq.eth'
const NOW_MS = 1_793_353_600_000
const registry = createStandardRegistry(OFFICIAL_MODULES)
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW_MS + 60_000, signal: new AbortController().signal }
const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'

type Call = Parameters<StandardRouter['callInternal']>
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')
const upload = (text: string | Uint8Array, filename: string, options: { gzip?: boolean, type?: string } = {}): { filename: string, content: Uint8Array, metadata: Uint8Array } =>
  encodeUpload(typeof text === 'string' ? new TextEncoder().encode(text) : text, filename, options)

interface Options {
  chainId?: number
  parties?: ServedParties
  /** Receipts: the status of each hash, or null while the transaction is not mined. */
  receipt?: (hash: string, step: number) => { status: number | null } | null
  /** Fails the send of the step at this index with the given error code. */
  failSend?: (step: number) => string | undefined
  /** Answers the person's confirmation (a rejection, or a sheet still open), in place of signing. */
  sign?: (transactions: unknown[]) => Promise<unknown>
  /** The address the wallet gives a site, by the site the call serves; one account for every site by default. */
  addressOf?: (site: string | undefined) => string
  /** Holds each sendRawTransaction until it resolves, as a node that answers slowly does. */
  beforeSend?: () => Promise<void>
  delayMs?: number
  deps?: Partial<EthfsNodeDeps>
}

function rig (options: Options = {}) {
  const chain = new FakeChain()
  const made: Call[] = []
  const logs: string[] = []
  const reports: string[] = []
  const sent: Array<{ hash: string, tx: PlannedTransaction }> = []
  const signed = new Map<string, PlannedTransaction>()
  let inFlight = 0
  let maxInFlight = 0
  let counter = 0
  const reader = chain.reader()

  async function answer (...call: Call): Promise<unknown> {
    const [, code, fn, args, callOptions] = call
    if (code === 'ETH_0_1' && fn === 'getAddresses') return [(options.addressOf ?? (() => ADDRESS))((callOptions.parent as { onBehalfOf?: string } | undefined)?.onBehalfOf)]
    if (code === 'ETH_0_1') {
      if (options.sign !== undefined) return await options.sign(args[0] as unknown[])
      return (args[0] as PlannedTransaction[]).map((tx) => {
        counter++
        const raw = Uint8Array.from([0xf8, counter >> 8, counter & 255])
        signed.set(hex(raw), tx)
        return raw
      })
    }
    switch (fn) {
      case 'chainId': return options.chainId ?? 1
      case 'call': {
        const reply = await reader.call(args[0] as { to: string, data: Uint8Array })
        return { data: reply.data, revert: reply.revert ?? null, offchainLookup: null }
      }
      case 'getCode': return await reader.getCode(args[0] as string)
      case 'getStorageAt': return await reader.getStorageAt(args[0] as string, args[1] as string)
      case 'sendRawTransaction': {
        await options.beforeSend?.()
        const step = sent.length
        const failing = options.failSend?.(step)
        if (failing !== undefined) throw fail(failing as 'invalid', 'refused')
        const tx = signed.get(hex(args[0] as Uint8Array)) as PlannedTransaction
        chain.execute(tx)
        const hash = `0x${(sent.length + 1).toString(16).padStart(64, '0')}`
        sent.push({ hash, tx })
        return hash
      }
      case 'getTransactionReceipt': {
        const at = sent.findIndex((each) => each.hash === args[0])
        return options.receipt === undefined ? { status: 1 } : options.receipt(args[0] as string, at)
      }
      default: throw fail('invalid', 'no such function')
    }
  }

  const callInternal = vi.fn(async (...call: Call) => {
    made.push(call)
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    try {
      if (options.delayMs !== undefined) await new Promise((resolve) => setTimeout(resolve, options.delayMs))
      return await answer(...call)
    } finally {
      inFlight--
    }
  })
  let parties: ServedParties = options.parties ?? { caller: SITE, sender: 4 }
  const setParties = (next: ServedParties): void => { parties = next }
  const provider = createEthfsProvider({
    now: () => Date.now(),
    partiesOf: (context) => context === ctx ? parties : undefined,
    routedApp: () => false,
    callInternal,
    log: (line) => { logs.push(line) },
    report: { answered: () => { reports.push('answered') }, failed: () => { reports.push('failed') } },
    pollMs: 1,
    ...options.deps
  })
  const call = async (fn: string, ...args: unknown[]): Promise<any> => await provider.call('ETHFS_0_1', fn, args, ctx)
  return { provider, call, chain, made, logs, reports, sent, callInternal, setParties, maxInFlight: () => maxInFlight }
}

const code = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: { code?: string }) => error.code ?? String(error))
const finished = async (call: (fn: string, ...args: unknown[]) => Promise<any>, id: string): Promise<any> => {
  let progress: any
  await vi.waitFor(async () => {
    progress = await call('uploadStatus', id)
    expect(progress.state).not.toBe('sending')
    expect(progress.state).not.toBe('awaiting-confirmation')
  })
  return progress
}

describe('ETHFS_0_1 reads', () => {
  it('answers whether a file exists and the address of it, from the FileStore of the Ethereum node the person has', async () => {
    const { call, chain, made } = rig()
    const pointer = chain.addText('snake.svg', upload('<svg/>', 'snake.svg').content)
    expect(await call('fileExists', 'snake.svg')).toBe(true)
    expect(await call('pointerOf', 'snake.svg')).toBe(pointer)
    expect(await call('fileExists', 'nothing.svg')).toBe(false)
    expect(await call('pointerOf', 'nothing.svg')).toBeNull()
    expect(registry.checkResult('ETHFS_0_1', 'pointerOf', pointer).ok).toBe(true)
    expect(made.every(([principal, readCode]) => principal === ETHFS_PRINCIPAL && readCode === 'ETH_NET_0_1')).toBe(true)
  })

  it('reads a file by name, undoing the uploader\'s wrapping, and by pointer or eth:// address, as it is kept', async () => {
    const { call, chain } = rig()
    const page = upload('<h1>hi</h1>', 'a/page.html')
    const pointer = chain.addText('a/page.html', page.content)
    expect(new TextDecoder().decode(await call('readFile', 'a/page.html'))).toBe('<h1>hi</h1>')
    expect(await call('readFile', 'a/page.html', 'stored')).toEqual(page.content)
    expect(await call('readFile', pointer)).toEqual(page.content)
    expect(await call('readFile', `eth://${pointer}`)).toEqual(page.content)
    expect(new TextDecoder().decode(await call('readFile', pointer, 'base64'))).toBe('<h1>hi</h1>')
    expect(new TextDecoder().decode(await call('readFile', `eth://${pointer}`, 'uploader'))).toBe('<h1>hi</h1>')
  })

  it('undoes gzip for a name ending in .gz, as the uploader writes it', async () => {
    const { call, chain } = rig()
    const zipped = upload('compress me, compress me, compress me', 'app.js', { gzip: true })
    chain.addText(zipped.filename, zipped.content)
    expect(zipped.filename).toBe('app.js.gz')
    expect(new TextDecoder().decode(await call('readFile', 'app.js.gz'))).toBe('compress me, compress me, compress me')
  })

  it('refuses a file whose base64 undone is more than a call answers as limit, as stored and gunzipped files already are', async () => {
    const { call, chain, logs } = rig()
    const big = new Uint8Array(4_500_000).map((_, i) => (i * 7919 + (i >> 8) * 31) % 251 + 1)
    const stored = upload(big, 'big.bin')
    expect(stored.content.length).toBe(6_000_000)
    chain.addText('big.bin', stored.content)
    expect(await code(call('readFile', 'big.bin'))).toBe('limit')
    expect(await code(call('readFile', 'big.bin', 'base64'))).toBe('limit')
    expect(await code(call('readFile', 'big.bin', 'stored'))).toBe('limit')
    expect(logs.filter((line) => line.includes('refused as limit (too-large)'))).toHaveLength(3)
    const fits = upload(big.subarray(0, 3_000_000), 'fits.bin')
    chain.addText('fits.bin', fits.content)
    expect((await call('readFile', 'fits.bin')).length).toBe(3_000_000)
  }, 60_000)

  it('refuses a name no file holds, a malformed name or address, and a file of another wrapping than it is read as, as invalid', async () => {
    const { call, chain, made, logs } = rig()
    chain.addText('plain.txt', new TextEncoder().encode('not base64 at all!'))
    expect(await code(call('readFile', 'missing.txt'))).toBe('invalid')
    expect(await code(call('readFile', ''))).toBe('invalid')
    expect(await code(call('readFile', 'eth://0x1234'))).toBe('invalid')
    expect(await code(call('fileExists', 'a\u0000b'))).toBe('invalid')
    expect(await code(call('readFile', 'plain.txt'))).toBe('invalid')
    expect(logs.some((line) => line.includes('readFile refused as invalid (not-found)'))).toBe(true)
    expect(logs.some((line) => line.includes('bad-encoding'))).toBe(true)
    // The malformed ones are refused before the network is asked.
    expect(made.filter(([, , fn]) => fn === 'call' || fn === 'getStorageAt').length).toBeLessThanOrEqual(2)
  })

  it('refuses a node that answers bytes which do not hash to the address, as a source that could not answer, and counts it against the node', async () => {
    const { call, chain, reports } = rig()
    const pointer = chain.addText('lie.txt', upload('truth', 'lie.txt').content)
    chain.codes.set(pointer, new Uint8Array([0, 1, 2, 3]))
    expect(await code(call('readFile', 'lie.txt'))).toBe('unavailable')
    expect(reports).toContain('failed')
  })

  it('says plainly that a chain has no EthFS, for Hoodi, before it reads or plans anything', async () => {
    const { call, made, logs } = rig({ chainId: 560048 })
    expect(await code(call('readFile', 'snake.svg'))).toBe('invalid')
    expect(await code(call('fileExists', 'snake.svg'))).toBe('invalid')
    expect(await code(call('uploadFile', 'a.txt', new Uint8Array([1])))).toBe('invalid')
    expect(logs[0]).toContain('Hoodi')
    expect(logs[0]).toContain('has no EthFS')
    expect(made.map(([, , fn]) => fn).every((fn) => fn === 'chainId')).toBe(true)
  })

  it('makes every call as the EthFS principal on the party the chain serves, for the site and the tab', async () => {
    const { call, chain, made } = rig({ parties: { caller: 'integration:https://shop.example#cart', onBehalfOf: SITE, sender: 4 } })
    chain.addText('a.txt', upload('a', 'a.txt').content)
    await call('readFile', 'a.txt')
    expect(made.length).toBeGreaterThan(2)
    for (const [principal, readCode, , , options] of made) {
      expect([principal, readCode]).toEqual([ETHFS_PRINCIPAL, 'ETH_NET_0_1'])
      expect(options.parent).toMatchObject({ caller: 'integration:https://shop.example#cart', onBehalfOf: SITE, sender: 4, depth: 1 })
    }
  })

  it('makes the calls inside the chain of the site an integration serves, so the space they keep in is the site\'s, not the integration\'s', async () => {
    const { call, chain, made } = rig({ parties: { caller: 'integration:https://shop.example#cart', root: SITE, onBehalfOf: SITE, sender: 4 } })
    chain.addText('a.txt', upload('a', 'a.txt').content)
    await call('readFile', 'a.txt')
    expect(made.length).toBeGreaterThan(2)
    for (const [, , , , options] of made) expect(options.parent).toMatchObject({ caller: 'integration:https://shop.example#cart', root: SITE, onBehalfOf: SITE, sender: 4 })
  })

  it('refuses an integration that stores for a site, before any plan or sheet, and says so in the report', async () => {
    const { call, made, logs } = rig({ parties: { caller: 'integration:https://shop.example#cart', onBehalfOf: SITE, sender: 4 } })
    expect(await code(call('uploadFile', 'a.txt', new Uint8Array([1])))).toBe('denied')
    expect(await code(call('uploadFolder', 'site', [{ path: 'site/a.txt', bytes: new Uint8Array([1]) }]))).toBe('denied')
    expect(made).toEqual([])
    expect(logs.join('\n')).toContain('refused')
  })

  it('holds the calls to the Ethereum node to a dozen at once, however many chunks a file has', async () => {
    const rigged = rig({ delayMs: 2 })
    const big = new Uint8Array(24_575 * 40).map((_, i) => (i * 7) % 250 + 1)
    rigged.chain.addText('big.bin', upload(big, 'big.bin').content)
    expect((await rigged.call('readFile', 'big.bin')).length).toBe(big.length)
    expect(rigged.maxInFlight()).toBeLessThanOrEqual(12)
    expect(rigged.maxInFlight()).toBeGreaterThan(1)
  })

  it('answers nothing for an app the person routed through a tunnel, or for a code or function it does not have', async () => {
    const routed = rig({ deps: { routedApp: () => true } })
    expect(await code(routed.call('fileExists', 'a'))).toBe('unavailable')
    expect(routed.made).toEqual([])
    const plain = rig()
    expect(await code(plain.call('nothing'))).toBe('unavailable')
    expect(await code(plain.provider.call('ETH_0_1', 'fileExists', ['a'], ctx))).toBe('unavailable')
    expect(await code(plain.provider.call('ETHFS_0_1', 'fileExists', ['a'], { ...ctx }))).toBe('unavailable')
  })

  it('reports each call to the node as answered, and a node that is down as failed', async () => {
    const up = rig()
    await up.call('fileExists', 'a')
    expect(up.reports).toEqual(['answered', 'answered'])
    const down = rig({ deps: { callInternal: async () => { throw fail('unavailable', 'down') } } })
    expect(await code(down.call('fileExists', 'a'))).toBe('unavailable')
    expect(down.reports).toContain('failed')
  })
})

describe('ETHFS_0_1 uploads', () => {
  it('plans, asks for one signature of the whole series, answers progress, and sends in order until the file reads back', async () => {
    const { call, chain, made, sent } = rig()
    const progress = await call('uploadFile', 'site/hello.txt', new TextEncoder().encode('hello'), { type: 'text/plain' })
    expect(registry.checkResult('ETHFS_0_1', 'uploadFile', progress).ok).toBe(true)
    expect(progress.state).toBe('awaiting-confirmation')
    expect(progress.chainId).toBe(1)
    expect(progress.steps.map((step: { kind: string }) => step.kind)).toEqual(['chunk', 'file'])
    expect(progress.files).toHaveLength(1)
    expect(progress.files[0]).toMatchObject({ filename: 'site/hello.txt', published: 'new' })
    expect(progress.files[0].url).toBe(`eth://${progress.files[0].pointer}`)

    const signing = made.filter(([, signCode, signFn]) => signCode === 'ETH_0_1' && signFn === 'signTransactions')
    expect(signing).toHaveLength(1)
    const [principal, signCode, fn, args, options] = signing[0] as Call
    expect([principal, signCode, fn]).toEqual([ETHFS_PRINCIPAL, 'ETH_0_1', 'signTransactions'])
    expect((args[0] as unknown[])).toHaveLength(2)
    // The sheet is asked by a call of its own, for the site and the tab: it takes no deadline from the call that planned the series.
    expect(options).toMatchObject({ onBehalfOf: SITE, sender: 4 })
    expect(options.parent).toBeUndefined()
    expect(registry.checkCall('ETH_0_1', 'signTransactions', args).ok).toBe(true)

    const done = await finished(call, progress.id)
    expect(done.state).toBe('done')
    expect(done.steps.map((step: { state: string }) => step.state)).toEqual(['mined', 'mined'])
    expect(done.steps.every((step: { hash: string | null }) => typeof step.hash === 'string')).toBe(true)
    expect(sent.map((each) => each.tx.to)).toEqual([SINGLETON_FACTORY, FILE_STORE_ADDRESS])
    expect(new TextDecoder().decode(await call('readFile', 'site/hello.txt'))).toBe('hello')
  })

  it('sends with the EthFS principal for the site and the tab, never a call of its own naming, and one at a time', async () => {
    const { call, made } = rig({ receipt: () => ({ status: 1 }) })
    const progress = await call('uploadFile', 'a.txt', new TextEncoder().encode('a'))
    await finished(call, progress.id)
    const sends = made.filter(([, , fn]) => fn === 'sendRawTransaction')
    expect(sends).toHaveLength(2)
    for (const [principal, netCode, , , options] of sends) {
      expect([principal, netCode]).toEqual([ETHFS_PRINCIPAL, 'ETH_NET_0_1'])
      expect(options).toMatchObject({ onBehalfOf: SITE, sender: 4 })
      expect(options.parent).toBeUndefined()
    }
    for (const each of made) expect(each[0]).toBe(ETHFS_PRINCIPAL)
    expect(new Set(made.map((each) => each[1]))).toEqual(new Set(['ETH_NET_0_1', 'ETH_0_1']))
    // Of the wallet the node asks the address a series is signed from, and the series: nothing else.
    expect(made.filter(([, netCode]) => netCode === 'ETH_0_1').map(([, , fn]) => fn).sort()).toEqual(['getAddresses', 'signTransactions'])
  })

  it('stores a folder of two files with a manifest each, one signature for all, and reads it back', async () => {
    const { call, made } = rig()
    const progress = await call('uploadFolder', 'site', [
      { path: 'index.html', bytes: new TextEncoder().encode('<h1>hi</h1>'), type: 'text/html' },
      { path: 'css/app.css', bytes: new TextEncoder().encode('body{}'), type: 'text/css' }
    ])
    expect(registry.checkResult('ETHFS_0_1', 'uploadFolder', progress).ok).toBe(true)
    await finished(call, progress.id)
    expect(made.filter(([, signCode, signFn]) => signCode === 'ETH_0_1' && signFn === 'signTransactions')).toHaveLength(1)
    expect(progress.steps.filter((step: { kind: string }) => step.kind === 'manifest')).toHaveLength(2)
    expect(progress.files.map((file: { filename: string }) => file.filename)).toEqual(['site/index.html', 'site/css/app.css', 'site/css/.ethfs-folder.json', 'site/.ethfs-folder.json'])
    const done = await finished(call, progress.id)
    expect(done.state).toBe('done')
    const root = JSON.parse(new TextDecoder().decode(await call('readFile', 'site/.ethfs-folder.json'))) as { entries: Array<{ name: string, type: string, pointer: string }> }
    expect(root.entries.map((entry) => `${entry.name}:${entry.type}`)).toEqual(['css:folder', 'index.html:file'])
    const css = JSON.parse(new TextDecoder().decode(await call('readFile', root.entries[0]?.pointer, 'base64'))) as { entries: Array<{ name: string, pointer: string }> }
    expect(css.entries.map((entry) => entry.name)).toEqual(['app.css'])
    expect(new TextDecoder().decode(await call('readFile', 'site/css/app.css'))).toBe('body{}')
  })

  it('sends nothing, and asks nothing, for what the chain already holds', async () => {
    const { call, made } = rig()
    const first = await call('uploadFile', 'same.txt', new TextEncoder().encode('same'))
    await finished(call, first.id)
    const signs = made.filter(([, signCode, signFn]) => signCode === 'ETH_0_1' && signFn === 'signTransactions').length
    const again = await call('uploadFile', 'same.txt', new TextEncoder().encode('same'))
    expect(again.state).toBe('nothing-to-send')
    expect(again.steps).toEqual([])
    expect(again.files[0].published).toBe('already')
    expect(made.filter(([, signCode, signFn]) => signCode === 'ETH_0_1' && signFn === 'signTransactions')).toHaveLength(signs)
  })

  it('refuses a name another file holds, plainly in the report and as invalid to the page', async () => {
    const { call, chain, logs } = rig()
    chain.addText('taken.txt', upload('first', 'taken.txt').content)
    expect(await code(call('uploadFile', 'taken.txt', new TextEncoder().encode('second')))).toBe('invalid')
    expect(logs.some((line) => line.includes('(taken)') && line.includes('already holds another file'))).toBe(true)
  })

  it('stores nothing and sends nothing when the person does not confirm, and ends the upload cancelled', async () => {
    const { call, chain, sent, made, logs } = rig({ sign: async () => { throw fail('denied', 'no') } })
    const progress = await call('uploadFile', 'no.txt', new TextEncoder().encode('no'))
    expect(progress.state).toBe('awaiting-confirmation')
    const ended = await finished(call, progress.id)
    expect(ended.state).toBe('cancelled')
    expect(ended.steps.map((step: { state: string }) => step.state)).toEqual(['skipped', 'skipped'])
    expect(registry.checkResult('ETHFS_0_1', 'uploadStatus', ended).ok).toBe(true)
    expect(sent).toEqual([])
    expect(chain.files.size).toBe(0)
    expect(made.some(([, , fn]) => fn === 'sendRawTransaction')).toBe(false)
    expect(logs.some((line) => line.includes('was not confirmed'))).toBe(true)
  })

  it('ends failed, with nothing sent, for a wallet that answers other than one signed transaction for each planned one', async () => {
    const { call, sent } = rig({ sign: async () => [new Uint8Array([1])] })
    const progress = await call('uploadFile', 'a.txt', new TextEncoder().encode('a'))
    const ended = await finished(call, progress.id)
    expect(ended.state).toBe('failed')
    expect(ended.steps[0].error).toContain('could not sign')
    expect(sent).toEqual([])
  })

  it('answers the call before the person has confirmed, so the sheet has the time of a sheet and not what planning left', async () => {
    let confirm: (signed: unknown) => void = () => {}
    const { call, sent, made } = rig({ sign: async (transactions) => await new Promise((resolve) => { confirm = () => { resolve(transactions.map((_, i) => Uint8Array.of(0xf8, 0, i + 1))) } }) })
    const progress = await call('uploadFile', 'late.txt', new TextEncoder().encode('late'))
    expect(progress.state).toBe('awaiting-confirmation')
    expect((await call('uploadStatus', progress.id)).state).toBe('awaiting-confirmation')
    expect(sent).toEqual([])
    expect(made.filter(([, , fn]) => fn === 'signTransactions')).toHaveLength(1)
    expect(await call('uploadCancel', progress.id)).toBe(true)
    confirm(undefined)
    expect((await call('uploadStatus', progress.id)).state).toBe('cancelled')
    expect(sent).toEqual([])
  })

  it('refuses a series that carries more than one confirmation holds, before it asks, and calls a single file too large and not a matter of parts', async () => {
    const { call, made, logs } = rig()
    expect(await code(call('uploadFile', 'big.bin', new Uint8Array(800_000).map((_, i) => (i * 13) % 250 + 1)))).toBe('limit')
    expect(made.some(([, signCode, fn]) => signCode === 'ETH_0_1' && fn === 'signTransactions')).toBe(false)
    const line = logs.find((each) => each.includes('refused as limit')) ?? ''
    expect(line).toContain('this file is too large to store here')
    expect(line).toContain('about 700,000 bytes')
    expect(line).not.toContain('in parts')
  })

  it('stores a file of 700,000 bytes that does not compress, and refuses one of 720,000, so the figure it states is the real one', async () => {
    const noisy = (size: number): Uint8Array => new Uint8Array(size).map((_, i) => (i * 7919 + (i >> 8) * 31) % 251 + 1)
    const fits = rig()
    expect((await fits.call('uploadFile', 'fits.bin', noisy(700_000))).state).toBe('awaiting-confirmation')
    const over = rig()
    expect(await code(over.call('uploadFile', 'over.bin', noisy(720_000)))).toBe('limit')
  })

  it('tells a folder that is too large to store the files in parts', async () => {
    const { call, logs } = rig()
    const files = [0, 1].map((n) => ({ path: `f${String(n)}.bin`, bytes: new Uint8Array(400_000).map((_, i) => (i * 13 + n) % 250 + 1) }))
    expect(await code(call('uploadFolder', 'site', files))).toBe('limit')
    expect(logs.find((each) => each.includes('refused as limit'))).toContain('store the files in parts')
  })

  it('stops at a step that fails, says why in plain words, skips the rest, and puts a line in the report', async () => {
    const { call, sent, logs } = rig({ failSend: (step) => step === 1 ? 'invalid' : undefined })
    const progress = await call('uploadFile', 'a.txt', new TextEncoder().encode('a'))
    const done = await finished(call, progress.id)
    expect(done.state).toBe('failed')
    expect(done.steps.map((step: { state: string }) => step.state)).toEqual(['mined', 'failed'])
    expect(done.steps[1].error).toContain('the Ethereum network refused the transaction')
    expect(sent).toHaveLength(1)
    expect(logs.some((line) => line.includes('stopped at step 2 of 2 (file'))).toBe(true)
    expect(registry.checkResult('ETHFS_0_1', 'uploadStatus', done).ok).toBe(true)
  })

  it('treats a chunk that reverted but is on the chain as stored, and a file that reverted as a failure', async () => {
    const chunkOnly = rig({ receipt: (_hash, step) => ({ status: step === 0 ? 0 : 1 }) })
    const stored = await chunkOnly.call('uploadFile', 'a.txt', new TextEncoder().encode('a'))
    const ok = await finished(chunkOnly.call, stored.id)
    expect(ok.state).toBe('done')
    expect(ok.steps.map((step: { state: string }) => step.state)).toEqual(['mined', 'mined'])
    const everything = rig({ receipt: () => ({ status: 0 }) })
    const bad = await everything.call('uploadFile', 'b.txt', new TextEncoder().encode('b'))
    const done = await finished(everything.call, bad.id)
    expect(done.state).toBe('failed')
    expect(done.steps.map((step: { state: string }) => step.state)).toEqual(['mined', 'failed'])
    expect(done.steps[1].error).toBe('the transaction was mined and reverted')
  })

  it('cancels the transactions not yet sent, and says so once', async () => {
    const { call, sent } = rig({ receipt: () => null })
    const progress = await call('uploadFile', 'a.txt', new TextEncoder().encode('a'))
    await vi.waitFor(async () => { expect((await call('uploadStatus', progress.id)).steps[0].state).toBe('sent') })
    expect(await call('uploadCancel', progress.id)).toBe(true)
    const status = await call('uploadStatus', progress.id)
    expect(status.state).toBe('stopping')
    expect(status.steps.map((step: { state: string }) => step.state)).toEqual(['sent', 'skipped'])
    expect(await call('uploadCancel', progress.id)).toBe(false)
    expect(sent).toHaveLength(1)
  })

  it('keeps the account held when the upload is stopped while a transaction is being handed to the node, and sends nothing after it', async () => {
    let release: () => void = () => {}
    let mined = false
    const gate = new Promise<void>((resolve) => { release = resolve })
    const { call, made, sent, logs } = rig({ beforeSend: async () => { await gate }, receipt: () => mined ? { status: 1 } : null })
    const progress = await call('uploadFile', 'a.txt', new TextEncoder().encode('a'))
    await vi.waitFor(() => { expect(made.some(([, , fn]) => fn === 'sendRawTransaction')).toBe(true) })
    expect(await call('uploadCancel', progress.id)).toBe(true)
    expect((await call('uploadStatus', progress.id)).state).toBe('stopping')
    expect(await code(call('uploadFile', 'b.txt', new TextEncoder().encode('b')))).toBe('limit')
    expect(logs.at(-1)).toContain('that was stopped still has a transaction waiting to be mined')
    release()
    await vi.waitFor(async () => { expect((await call('uploadStatus', progress.id)).steps[0].state).toBe('sent') })
    expect(await code(call('uploadFile', 'b.txt', new TextEncoder().encode('b')))).toBe('limit')
    mined = true
    await vi.waitFor(async () => { expect((await call('uploadStatus', progress.id)).state).toBe('cancelled') })
    expect(sent).toHaveLength(1)
    expect((await call('uploadFile', 'b.txt', new TextEncoder().encode('b'))).state).toBe('awaiting-confirmation')
  })

  it('says why a stopped upload still holds the account, in the report, and ends it cancelled once its transaction is mined', async () => {
    let mined = false
    const { call, logs } = rig({ receipt: () => mined ? { status: 1 } : null })
    const progress = await call('uploadFile', 'a.txt', new TextEncoder().encode('a'))
    await vi.waitFor(async () => { expect((await call('uploadStatus', progress.id)).steps[0].state).toBe('sent') })
    // While it runs, the person is told to wait for it or cancel it.
    expect(await code(call('uploadFile', 'b.txt', new TextEncoder().encode('b')))).toBe('limit')
    expect(logs.at(-1)).toContain('wait for it to end or cancel it')
    await call('uploadCancel', progress.id)
    // Cancelled already, so there is nothing left to cancel: the words say the transaction is what is waited for.
    expect(await code(call('uploadFile', 'b.txt', new TextEncoder().encode('b')))).toBe('limit')
    expect(logs.at(-1)).toContain('that was stopped still has a transaction waiting to be mined')
    expect(logs.at(-1)).not.toContain('cancel it')
    expect(await code(call('uploadFolder', 'site', [{ path: 'c.txt', bytes: new TextEncoder().encode('c') }]))).toBe('limit')
    expect((await call('uploadStatus', progress.id)).state).toBe('stopping')
    mined = true
    await vi.waitFor(async () => { expect((await call('uploadStatus', progress.id)).state).toBe('cancelled') })
    expect((await call('uploadFile', 'b.txt', new TextEncoder().encode('b'))).state).toBe('awaiting-confirmation')
  })

  it('answers status and cancel to the party that started the upload alone', async () => {
    const mine = rig({ receipt: () => null })
    const progress = await mine.call('uploadFile', 'a.txt', new TextEncoder().encode('a'))
    mine.setParties({ caller: 'https://other.example', sender: 5 })
    expect(await code(mine.call('uploadStatus', progress.id))).toBe('invalid')
    expect(await code(mine.call('uploadCancel', progress.id))).toBe('invalid')
    mine.setParties({ caller: 'integration:https://shop.example#cart', onBehalfOf: SITE, sender: 4 })
    expect(await code(mine.call('uploadStatus', progress.id))).toBe('invalid')
    mine.setParties({ caller: SITE, sender: 4 })
    expect(await code(mine.call('uploadStatus', 'no-such-id'))).toBe('invalid')
    await vi.waitFor(async () => { expect((await mine.call('uploadStatus', progress.id)).state).toBe('sending') })
    await mine.call('uploadCancel', progress.id)
  })

  it('lets one account store one series at a time: a second upload is refused while the first awaits its confirmation or is being sent, and signs no nonce the first holds', async () => {
    const { call, made } = rig({ receipt: () => null })
    const signs = (): number => made.filter(([, , fn]) => fn === 'signTransactions').length
    const first = await call('uploadFile', 'a.txt', new TextEncoder().encode('a'))
    expect(await code(call('uploadFile', 'b.txt', new TextEncoder().encode('b')))).toBe('limit')
    expect(await code(call('uploadFolder', 'site', [{ path: 'c.txt', bytes: new TextEncoder().encode('c') }]))).toBe('limit')
    await vi.waitFor(() => { expect(made.some(([, , fn]) => fn === 'sendRawTransaction')).toBe(true) })
    expect((await call('uploadStatus', first.id)).state).toBe('sending')
    expect(await code(call('uploadFile', 'b.txt', new TextEncoder().encode('b')))).toBe('limit')
    expect(signs()).toBe(1)
    await vi.waitFor(async () => { expect((await call('uploadStatus', first.id)).steps[0].state).toBe('sent') })
    await call('uploadCancel', first.id)
    expect(await code(call('uploadFile', 'b.txt', new TextEncoder().encode('b')))).toBe('limit')
    expect(signs()).toBe(1)
  })

  it('refuses two calls that plan at once for one account, so only the first signs, however the two interleave', async () => {
    const { call, made } = rig({ delayMs: 2, receipt: () => null })
    const results = await Promise.allSettled([
      call('uploadFile', 'a.txt', new TextEncoder().encode('a')),
      call('uploadFile', 'b.txt', new TextEncoder().encode('b'))
    ])
    expect(results.map((each) => each.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect((results.find((each) => each.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'limit' })
    const fulfilled = results.find((each) => each.status === 'fulfilled') as PromiseFulfilledResult<{ id: string }>
    await vi.waitFor(() => { expect(made.filter(([, , fn]) => fn === 'signTransactions')).toHaveLength(1) })
    await call('uploadCancel', fulfilled.value.id)
  })

  it('holds the account for every site that shares it, and for no other: two sites on one address wait for each other, two addresses do not', async () => {
    const other = 'https://other.example'
    const shared = rig({ receipt: () => null })
    const first = await shared.call('uploadFile', 'a.txt', new TextEncoder().encode('a'))
    shared.setParties({ caller: other, sender: 5 })
    expect(await code(shared.call('uploadFile', 'b.txt', new TextEncoder().encode('b')))).toBe('limit')
    shared.setParties({ caller: SITE, sender: 4 })
    await shared.call('uploadCancel', first.id)
    const apart = rig({ receipt: () => null, addressOf: (site) => site === SITE ? ADDRESS : '0x00000000000000000000000000000000000000AA' })
    const mine = await apart.call('uploadFile', 'a.txt', new TextEncoder().encode('a'))
    apart.setParties({ caller: other, sender: 5 })
    const theirs = await apart.call('uploadFile', 'b.txt', new TextEncoder().encode('b'))
    expect(theirs.state).toBe('awaiting-confirmation')
    await apart.call('uploadCancel', theirs.id)
    apart.setParties({ caller: SITE, sender: 4 })
    await apart.call('uploadCancel', mine.id)
  })

  it('frees the account when the upload ends however it ends, and refuses the next one with no plan when the wallet names no address', async () => {
    const declined = rig({ sign: async () => { throw fail('denied', 'no') } })
    const first = await declined.call('uploadFile', 'a.txt', new TextEncoder().encode('a'))
    await finished(declined.call, first.id)
    expect((await declined.call('uploadFile', 'b.txt', new TextEncoder().encode('b'))).state).toBe('awaiting-confirmation')
    const nameless = rig({ addressOf: () => 'not an address' })
    expect(await code(nameless.call('uploadFile', 'a.txt', new TextEncoder().encode('a')))).toBe('unavailable')
    expect(nameless.made.some(([, , fn]) => fn === 'signTransactions')).toBe(false)
  })

  it('stores a name ending in .gz only when asked to gzip it, and refuses it plainly otherwise', async () => {
    const { call, made, logs } = rig()
    expect(await code(call('uploadFile', 'backup.tar.gz', new Uint8Array([0x1f, 0x8b, 8, 0, 0])))).toBe('invalid')
    expect(await code(call('uploadFile', 'notes.gz', new TextEncoder().encode('plain text'), { gzip: false }))).toBe('invalid')
    const line = logs.find((each) => each.includes('refused as invalid (bad-name)')) ?? ''
    expect(line).toContain('ends in .gz')
    expect(line).toContain('pick another name')
    expect(line).toContain('gzip')
    expect(made.some(([, , fn]) => fn === 'signTransactions')).toBe(false)
    const zipped = await call('uploadFile', 'notes.gz', new TextEncoder().encode('plain text, plain text, plain text'), { gzip: true })
    expect(zipped.files[0].filename).toBe('notes.gz.gz')
    await finished(call, zipped.id)
    expect(new TextDecoder().decode(await call('readFile', 'notes.gz.gz'))).toBe('plain text, plain text, plain text')
    const named = await call('uploadFile', 'backup.tgz', new Uint8Array([0x1f, 0x8b, 8, 0, 0]))
    await finished(call, named.id)
    expect(Array.from(await call('readFile', 'backup.tgz'))).toEqual([0x1f, 0x8b, 8, 0, 0])
  })

  it('refuses a folder with a path ending in .gz, which it would store without compression, before any plan', async () => {
    const { call, made, logs } = rig()
    expect(await code(call('uploadFolder', 'site', [{ path: 'index.html', bytes: new TextEncoder().encode('<h1/>') }, { path: 'data/app.js.gz', bytes: new Uint8Array([0x1f, 0x8b]) }]))).toBe('invalid')
    expect(logs.find((each) => each.includes('bad-name'))).toContain('data/app.js.gz ends in .gz')
    expect(made).toEqual([])
  })
})

describe('the EthFS row of the Nodes list', () => {
  it('says what it uses on the line every row has, names the mark it shows, and carries no hand-written note beside it', () => {
    expect(networkNodeRows().filter((row) => row.id === ETHFS_NODE_ID)).toEqual([
      { builtIn: true, id: ETHFS_NODE_ID, type: 'network-node', key: 'ETHFS_0_1', name: 'EthFS', icon: 'ethereum', provides: ['ETHFS_0_1'], uses: [{ code: 'ETH_NET_0_1' }, { code: 'ETH_0_1' }], installedAt: 0 }
    ])
  })
})
