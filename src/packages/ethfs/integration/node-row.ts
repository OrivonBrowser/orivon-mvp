// The functions of `ETHFS_0_1`, over the EthFS library: files are read from the FileStore with every byte held against the address that names it, through the person's Ethereum nodes
// (`ETH_NET_0_1_READONLY`, as the call being answered was handed it), and stored as one plan of transactions the person confirms once, which the wallet signs and sends
// (`ETH_0_1_PLAN`: `sendPlan`, `planStatus`, `planCancel`). The node opens no connection and holds no key, and it learns nothing of who asks: the wallet pays from the address of the site
// the chain began at and answers a plan to that site and the caller alone. An upload call answers once the person confirmed the plan; the wallet then sends it, and what this node keeps
// of it is the files it stores (`uploads.ts`).
import type { IntegrationCallContext, IntegrationImplementation, OrivonIntegrationHost } from '../../../contracts/index.js'
import { decodeStored, encodeUpload, uploaderEncoding } from '../../../protocols/ethfs/encoding.js'
import { formatEthUrl, parseEthUrl } from '../../../protocols/ethfs/eth-url.js'
import { ETHFS_CHAIN_IDS } from '../../../protocols/ethfs/file-store.js'
import { checkFilename } from '../../../protocols/ethfs/filename.js'
import { planFolder } from '../../../protocols/ethfs/folder.js'
import { lookupPointer } from '../../../protocols/ethfs/lookup.js'
import { readEthfsFile } from '../../../protocols/ethfs/read.js'
import type { ReadTarget } from '../../../protocols/ethfs/read.js'
import type { EthfsReader } from '../../../protocols/ethfs/reader.js'
import { EthfsRefused } from '../../../protocols/ethfs/refused.js'
import type { RefusalReason } from '../../../protocols/ethfs/refused.js'
import { planWrite } from '../../../protocols/ethfs/write.js'
import type { PlannedTransaction } from '../../../protocols/ethfs/write.js'
import { chainName } from '../../../wallet/eth/eth-known.js'
import { PLAN_CODE } from './declaration.js'
import { EthereumUnavailable, ethereumReads } from './ethereum.js'
import type { EthereumReads } from './ethereum.js'
import type { StepKind, UploadFile, UploadKeep } from './uploads.js'

/** What `readFile` answers at most: the result limit of a call. */
const MAX_READ_BYTES = 4 * 1024 * 1024
/** The data one plan carries at most: the arguments of the wallet's call are held to 1 MiB, with room for the fields around the data. */
const MAX_PLAN_DATA_BYTES = 960_000
/** About how large one file can be and still fit a plan: base64 and the transaction around each chunk take a third more, so a file of 700,000 bytes stores and one of 720,000 does not. */
const ABOUT_SINGLE_FILE_BYTES = '700,000'
const MAX_FILES = 256
/** Calls to the Ethereum nodes in flight at once, for every site together. */
const NET_IN_FLIGHT = 12
const POINTER = /^0x[0-9a-fA-F]{40}$/

type Surface = Pick<OrivonIntegrationHost, 'refusal' | 'limit' | 'unavailable' | 'unsent'>
type Code = 'invalid' | 'limit' | 'unavailable'

export interface NodeOptions {
  /** Where the files of each upload are kept; the page's own storage. */
  readonly keep: UploadKeep
  /** Where a line for a report of a problem goes; the browser's own output, which orivon://report reads. */
  readonly log?: (line: string) => void
}

/** The wallet's answer to a plan: the id and the state of each step, never a signed byte. */
interface PlanProgress {
  readonly id: string
  readonly state: 'sending' | 'done' | 'failed' | 'cancelled' | 'stopping'
  readonly chainId: number
  readonly steps: ReadonlyArray<{ readonly state: 'waiting' | 'sent' | 'mined' | 'failed' | 'skipped', readonly hash: string | null, readonly error: string | null }>
}

/** What an upload call and `uploadStatus` answer. */
export interface UploadProgress {
  readonly id: string
  readonly state: PlanProgress['state'] | 'nothing-to-send'
  readonly chainId: number
  readonly files: readonly UploadFile[]
  readonly steps: ReadonlyArray<{ readonly kind: StepKind, readonly pointer: string, readonly hash: string | null, readonly state: PlanProgress['steps'][number]['state'], readonly error: string | null }>
}

/** The code each reason is told as: the request's fault is `invalid`, a source that lied or could not answer is `unavailable`, a size is `limit`. */
const REFUSED_AS: Readonly<Record<RefusalReason, Code>> = {
  mismatch: 'unavailable',
  'bad-answer': 'unavailable',
  'not-found': 'invalid',
  'not-a-file': 'invalid',
  'bad-name': 'invalid',
  empty: 'invalid',
  taken: 'invalid',
  'unsupported-chain': 'invalid',
  'malformed-file': 'invalid',
  'out-of-bounds': 'invalid',
  'size-mismatch': 'invalid',
  unverifiable: 'invalid',
  'bad-encoding': 'invalid',
  'bad-gzip': 'invalid',
  'trailing-data': 'invalid',
  'too-large': 'limit',
  bomb: 'limit'
}

const codeOf = (error: unknown): string | undefined => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code : undefined
}

/** Runs `work` at most `limit` at a time, in the order asked. */
function gateOf (limit: number): <T>(work: () => Promise<T>) => Promise<T> {
  let active = 0
  const waiting: Array<() => void> = []
  return async (work) => {
    if (active >= limit) await new Promise<void>((resolve) => { waiting.push(resolve) })
    else active++
    try {
      return await work()
    } finally {
      const next = waiting.shift()
      if (next === undefined) active--
      else next()
    }
  }
}

function targetOf (text: string): ReadTarget {
  if (text.startsWith('eth://')) {
    const pointer = parseEthUrl(text)
    if (pointer === undefined) throw new EthfsRefused('bad-name', 'an eth:// address is eth:// and a pointer, 0x and 40 hexadecimal digits')
    return { pointer }
  }
  if (POINTER.test(text)) return { pointer: text.toLowerCase() }
  checkFilename(text)
  return { filename: text }
}

const planStep = (tx: PlannedTransaction): { readonly to: string, readonly data: Uint8Array, readonly gas: number } => ({ to: tx.to, data: tx.data, gas: tx.gas })

const fileEntry = (filename: string, pointer: string, alreadyPublished: boolean): UploadFile => ({ filename, pointer, url: formatEthUrl(pointer), published: alreadyPublished ? 'already' : 'new' })

export function createEthfsNode (host: Surface, options: NodeOptions): IntegrationImplementation {
  /** The errors this node made with the browser's constructors: they are what the asker reads, so a handler that catches one lets it through as it is. */
  const raised = new WeakSet<object>()
  const own = (error: Error): Error => { raised.add(error); return error }
  const surface: Surface = {
    refusal: (reason, words) => own(host.refusal(reason, words)),
    limit: (reason, words) => own(host.limit(reason, words)),
    unavailable: (words) => own(host.unavailable(words)),
    unsent: (words) => own(host.unsent(words))
  }
  const log = options.log ?? ((line: string): void => { console.warn(line) })
  const gate = gateOf(NET_IN_FLIGHT)
  const { keep } = options

  /** One call that reads Ethereum for this call's chain, held to a dozen in flight for every site together. */
  const gated = (reads: EthereumReads): { readonly reader: EthfsReader, readonly block: string, readonly chainId: () => Promise<number> } => ({
    block: reads.block,
    chainId: async () => await gate(reads.chainId),
    reader: {
      call: async (transaction, block) => await gate(async () => await reads.reader.call(transaction, block ?? reads.block)),
      getCode: async (address, block) => await gate(async () => await reads.reader.getCode(address, block ?? reads.block)),
      getStorageAt: async (address, slot, block) => await gate(async () => await reads.reader.getStorageAt(address, slot, block ?? reads.block))
    }
  })

  /** The reads of one call, and the chain the person's nodes serve, which must hold the FileStore; Hoodi has none, and says so. */
  async function reading (context: IntegrationCallContext): Promise<ReturnType<typeof gated> & { readonly id: number }> {
    const reads = gated(await ethereumReads(context.use, 'with'))
    const id = await reads.chainId()
    if (!ETHFS_CHAIN_IDS.has(id)) throw new EthfsRefused('unsupported-chain', `${chainName(id)} has no EthFS: its FileStore is on Ethereum, Sepolia, Holesky and a few rollups`)
    return { ...reads, id }
  }

  async function read (context: IntegrationCallContext, args: readonly unknown[]): Promise<Uint8Array> {
    const target = targetOf(args[0] as string)
    const encoding = (args[1] ?? ('filename' in target ? 'uploader' : 'stored')) as 'uploader' | 'stored' | 'base64'
    const { reader, block } = await reading(context)
    const file = await readEthfsFile(reader, target, { via: 'storage', block, signal: context.signal })
    if (encoding === 'stored') {
      if (file.bytes.length > MAX_READ_BYTES) throw new EthfsRefused('too-large', `the file is ${String(file.bytes.length)} bytes, more than a call answers`)
      return file.bytes
    }
    const wrapping = encoding === 'uploader' && 'filename' in target ? uploaderEncoding(target.filename) : { base64: true, gzip: false }
    const decoded = decodeStored(file.bytes, wrapping, MAX_READ_BYTES)
    // Only gunzip is bounded by the limit above: base64 alone turns 6 MiB of stored text into more than a call answers.
    if (decoded.length > MAX_READ_BYTES) throw new EthfsRefused('too-large', `the file is ${String(decoded.length)} bytes once its wrapping is undone, more than a call answers`)
    return decoded
  }

  /** The wallet's plan group, as this call was handed it: a plan is asked inside the call it serves, so the wallet pays for the site that started the chain. */
  async function planOf (context: IntegrationCallContext): Promise<Record<string, (...args: unknown[]) => Promise<unknown>>> {
    const handle = await context.use(PLAN_CODE)
    if (handle === null) throw new EthereumUnavailable('no wallet answers a plan now')
    return handle as Record<string, (...args: unknown[]) => Promise<unknown>>
  }

  /** The code and the words of a refusal of the wallet's `sendPlan`; the log has both. */
  function refusalOf (error: unknown): { readonly code: string | undefined, readonly said: string } {
    const code = codeOf(error)
    const said = typeof (error as { message?: unknown } | null)?.message === 'string' ? String((error as { message: string }).message).slice(0, 200) : ''
    log(`ethfs: the wallet's plan was not taken (${code ?? 'no code'}): ${said}`)
    return { code, said }
  }

  /** What a refusal of the wallet's `sendPlan` is told as, in words that say whether anything was signed or sent: nothing was, except for a timeout, which does not say. */
  function unsigned (code: string | undefined, said: string): Error {
    switch (code) {
      case 'closed': return surface.unsent('you did not confirm it, so nothing was signed or sent')
      case 'limit': return surface.limit(said, 'an earlier upload or request on this account has not ended: try again once it has')
      case 'timeout': return surface.unavailable('your wallet did not answer: the upload may or may not have started')
      default: return surface.unsent('your wallet could not sign the plan, so nothing was sent')
    }
  }

  function progressOf (kept: { readonly files: readonly UploadFile[], readonly steps: ReadonlyArray<{ readonly kind: StepKind, readonly pointer: string }> }, plan: PlanProgress): UploadProgress {
    return {
      id: plan.id,
      state: plan.state,
      chainId: plan.chainId,
      files: kept.files,
      steps: kept.steps.map((step, at) => ({ kind: step.kind, pointer: step.pointer, hash: plan.steps[at]?.hash ?? null, state: plan.steps[at]?.state ?? 'waiting', error: plan.steps[at]?.error ?? null }))
    }
  }

  /** What a plan the person did not confirm is answered as: the upload cancelled and every step skipped, which its status answers too, since nothing was signed or sent. */
  const declinedProgress = (id: string, chainId: number, kept: { readonly files: readonly UploadFile[], readonly steps: ReadonlyArray<{ readonly kind: StepKind, readonly pointer: string }> }): UploadProgress => ({
    id,
    state: 'cancelled',
    chainId,
    files: kept.files,
    steps: kept.steps.map((step) => ({ kind: step.kind, pointer: step.pointer, hash: null, state: 'skipped', error: null }))
  })

  /** The plan, once made: the wallet is asked for it, and answers once the person confirmed it. */
  async function store (context: IntegrationCallContext, chainId: number, files: readonly UploadFile[], transactions: readonly PlannedTransaction[], manifests: ReadonlySet<string>, single: boolean): Promise<UploadProgress> {
    const owner = context.partition ?? ''
    if (transactions.length === 0) {
      const id = globalThis.crypto.randomUUID()
      keep.keep(id, { owner, files, steps: [], nothingToSend: { chainId } })
      return { id, state: 'nothing-to-send', chainId, files, steps: [] }
    }
    const data = transactions.reduce((sum, tx) => sum + tx.data.length, 0)
    if (data > MAX_PLAN_DATA_BYTES) {
      const carries = `${String(data)} bytes in ${String(transactions.length)} transactions, more than the ${String(MAX_PLAN_DATA_BYTES)} one plan holds`
      throw new EthfsRefused('too-large', single ? `this file is too large to store here: it carries ${carries}; a file can be about ${ABOUT_SINGLE_FILE_BYTES} bytes, more when gzip shrinks it` : `storing this carries ${carries}; store the files in parts`)
    }
    const steps = transactions.map((tx): { readonly kind: StepKind, readonly pointer: string } => ({ kind: tx.step === 'chunk' ? 'chunk' : manifests.has(tx.pointer) ? 'manifest' : 'file', pointer: tx.pointer }))
    const wallet = await planOf(context)
    let plan: PlanProgress
    try {
      plan = await wallet['sendPlan']?.({ chainId, steps: transactions.map(planStep) }) as PlanProgress
    } catch (error) {
      if (context.signal.aborted) throw error
      const { code, said } = refusalOf(error)
      // The person's no is an answer and not a failure: the site reads it from the state, as it reads a plan the person stopped.
      if (code === 'denied') {
        const id = globalThis.crypto.randomUUID()
        keep.keep(id, { owner, files, steps, declined: { chainId } })
        return declinedProgress(id, chainId, { files, steps })
      }
      throw unsigned(code, said)
    }
    if (typeof plan?.id !== 'string' || !Array.isArray(plan.steps)) throw surface.unavailable('your wallet answered the plan in a form this node does not know')
    keep.keep(plan.id, { owner, files, steps })
    return progressOf({ files, steps }, plan)
  }

  /**
   * An integration working for a site is not let store, read or stop the site's uploads: the sheet would name the site and drop the integration that asked, and the wallet answers
   * a plan to the pair of the caller and the site whatever integration sits between them.
   */
  function mustServeSite (context: IntegrationCallContext, doing: string): void {
    if (context.depth > 1) {
      log(`ethfs: an integration inside another integration's call asked to ${doing}; refused`)
      throw surface.refusal(`an integration cannot ${doing}`, `an integration cannot ${doing}`)
    }
  }
  const STORE_FOR_SITE = 'store files on a site\'s behalf'
  const ASK_AFTER_SITE = 'read or stop a site\'s uploads'

  async function uploadFile (context: IntegrationCallContext, args: readonly unknown[]): Promise<UploadProgress> {
    const [filename, content, given] = args as [string, Uint8Array, { readonly type?: string, readonly license?: string, readonly gzip?: boolean } | undefined]
    checkFilename(filename)
    mustServeSite(context, STORE_FOR_SITE)
    if (given?.gzip !== true && uploaderEncoding(filename).gzip) throw new EthfsRefused('bad-name', `${filename} ends in .gz, so it would be read back as gzip, which this file is not stored as: pick another name, or let Orivon compress it (gzip) and add the .gz itself`)
    const upload = encodeUpload(content, filename, { ...(given?.gzip === true ? { gzip: true } : {}), ...(given?.type === undefined ? {} : { type: given.type }), ...(given?.license === undefined ? {} : { license: given.license }) })
    const { reader, block, id: chainId } = await reading(context)
    const plan = await planWrite(reader, { chainId, filename: upload.filename, content: upload.content, metadata: upload.metadata, signal: context.signal, block })
    return await store(context, chainId, [fileEntry(plan.filename, plan.filePointer, plan.alreadyPublished)], plan.transactions, new Set(), true)
  }

  async function uploadFolder (context: IntegrationCallContext, args: readonly unknown[]): Promise<UploadProgress> {
    const [prefix, given] = args as [string, ReadonlyArray<{ readonly path: string, readonly bytes: Uint8Array, readonly type?: string }>]
    mustServeSite(context, STORE_FOR_SITE)
    const zipped = given.find((file) => uploaderEncoding(file.path).gzip)
    if (zipped !== undefined) throw new EthfsRefused('bad-name', `${zipped.path} ends in .gz, so it would be read back as gzip, and a folder is stored without compression: rename it`)
    const files = given.map((file) => {
      const upload = encodeUpload(file.bytes, file.path, file.type === undefined ? {} : { type: file.type })
      return { path: file.path, content: upload.content, metadata: upload.metadata }
    })
    const { reader, block, id: chainId } = await reading(context)
    const plan = await planFolder(reader, { chainId, prefix, files, signal: context.signal, block })
    if (plan.files.length > MAX_FILES) throw new EthfsRefused('too-large', `${String(plan.files.length)} files and manifests are more than the ${String(MAX_FILES)} one upload lists`)
    const manifests = new Set(plan.files.filter((file) => file.kind === 'manifest').map((file) => file.pointer))
    return await store(context, chainId, plan.files.map((file) => fileEntry(file.filename, file.pointer, file.alreadyPublished)), plan.transactions, manifests, given.length === 1)
  }

  async function uploadStatus (context: IntegrationCallContext, id: string): Promise<UploadProgress> {
    mustServeSite(context, ASK_AFTER_SITE)
    const owner = context.partition ?? ''
    const kept = keep.get(owner, id)
    if (kept?.nothingToSend !== undefined) return { id, state: 'nothing-to-send', chainId: kept.nothingToSend.chainId, files: kept.files, steps: [] }
    if (kept?.declined !== undefined) return declinedProgress(id, kept.declined.chainId, kept)
    const plan = await (await planOf(context))['planStatus']?.(id) as PlanProgress | null | undefined
    if (plan === null || plan === undefined) {
      // Only the owner's own record goes with the wallet's: an id asked by another space forgets nothing.
      if (kept !== undefined) keep.forget(id)
      throw new EthfsRefused('not-found', 'no upload has this id')
    }
    return progressOf(kept ?? { files: [], steps: plan.steps.map(() => ({ kind: 'chunk' as const, pointer: `0x${'0'.repeat(40)}` })) }, plan)
  }

  async function uploadCancel (context: IntegrationCallContext, id: string): Promise<boolean> {
    mustServeSite(context, ASK_AFTER_SITE)
    const owner = context.partition ?? ''
    const kept = keep.get(owner, id)
    if (kept?.nothingToSend !== undefined || kept?.declined !== undefined) return false
    const wallet = await planOf(context)
    if (await wallet['planStatus']?.(id) === null) {
      if (kept !== undefined) keep.forget(id)
      throw new EthfsRefused('not-found', 'no upload has this id')
    }
    return await wallet['planCancel']?.(id) === true
  }

  /** What a failure is told to the router, and what a report of the problem reads: the long sentence goes to the log and the browser's own cut of it to the asker. */
  function refused (fn: string, error: unknown, writes: boolean): Error {
    if (error instanceof EthfsRefused) {
      const code = REFUSED_AS[error.reason]
      log(`ethfs: ${fn} refused as ${code} (${error.reason}): ${error.message.slice(0, 200)}`)
      if (code === 'invalid') return surface.refusal(error.message, error.message)
      if (code === 'limit') return surface.limit(error.message, error.message)
      return writes ? surface.unsent(error.message) : surface.unavailable(error.message)
    }
    if (error instanceof EthereumUnavailable) {
      log(`ethfs: ${fn} could not read Ethereum`)
      return writes ? surface.unsent('no Ethereum node could answer') : surface.unavailable('no Ethereum node could answer')
    }
    log(`ethfs: ${fn} failed as ${codeOf(error) ?? 'unavailable'}`)
    return surface.unavailable('the call failed')
  }

  /** `body`, with every refusal turned into the error the browser reads: an abort is let through as it is. */
  const guarded = (fn: string, writes: boolean, body: (context: IntegrationCallContext, ...args: unknown[]) => Promise<unknown>) =>
    async (context: IntegrationCallContext, ...args: unknown[]): Promise<unknown> => {
      try {
        return await body(context, ...args)
      } catch (error) {
        if (context.signal.aborted || (typeof error === 'object' && error !== null && raised.has(error))) throw error
        throw refused(fn, error, writes)
      }
    }

  return {
    fileExists: guarded('fileExists', false, async (context, filename) => {
      checkFilename(filename as string)
      const { reader, block } = await reading(context)
      return await lookupPointer(reader, filename as string, { via: 'storage', block }) !== undefined
    }),
    pointerOf: guarded('pointerOf', false, async (context, filename) => {
      checkFilename(filename as string)
      const { reader, block } = await reading(context)
      return await lookupPointer(reader, filename as string, { via: 'storage', block }) ?? null
    }),
    readFile: guarded('readFile', false, async (context, ...args) => await read(context, args)),
    uploadFile: guarded('uploadFile', true, async (context, ...args) => await uploadFile(context, args)),
    uploadFolder: guarded('uploadFolder', true, async (context, ...args) => await uploadFolder(context, args)),
    uploadStatus: guarded('uploadStatus', false, async (context, id) => await uploadStatus(context, id as string)),
    uploadCancel: guarded('uploadCancel', false, async (context, id) => await uploadCancel(context, id as string))
  }
}
