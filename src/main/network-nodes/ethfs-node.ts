// ETHFS_0_1 answered by the browser, over the person's Ethereum node: files are read from the FileStore with every byte held against the
// address that names it, and written as one series of transactions the person confirms once. Every call to the network is ETH_NET_0_1's
// and every signature ETH_0_1's, made as the EthFS principal for the site the work serves, so the node opens no connection of its own.
// The upload calls answer once the series is planned: the person is asked for it, and the series sent, by a record that runs on after the call
// (`ethfs-uploads.ts`), so the time the plan took is not taken from the time a sheet has. A transaction the browser sends is one the person saw on the sheet.

import { fail } from '../../broker/errors.js'
import { ETHFS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { OrivonErrorCode } from '../../contracts/index.js'
import type { CallContext } from '../../standards/call-context.js'
import { sleepOrAbort } from '../../protocols/resolution/timing.js'
import { decodeStored, encodeUpload, uploaderEncoding } from '../../protocols/ethfs/encoding.js'
import { formatEthUrl, parseEthUrl } from '../../protocols/ethfs/eth-url.js'
import { ETHFS_CHAIN_IDS } from '../../protocols/ethfs/file-store.js'
import { checkFilename } from '../../protocols/ethfs/filename.js'
import { planFolder } from '../../protocols/ethfs/folder.js'
import { lookupPointer } from '../../protocols/ethfs/lookup.js'
import { readEthfsFile } from '../../protocols/ethfs/read.js'
import type { ReadTarget } from '../../protocols/ethfs/read.js'
import type { EthfsReader } from '../../protocols/ethfs/reader.js'
import { EthfsRefused } from '../../protocols/ethfs/refused.js'
import type { RefusalReason } from '../../protocols/ethfs/refused.js'
import { planWrite, signable } from '../../protocols/ethfs/write.js'
import type { PlannedTransaction } from '../../protocols/ethfs/write.js'
import { chainName } from '../../wallet/eth/eth-known.js'
import { servedForHost } from '../standards/builtin-providers/environment.js'
import type { BuiltinEnvironment } from '../standards/builtin-providers/environment.js'
import type { CodeProvider, InternalCallOptions, ServedParties, StandardRouter } from '../standards/standard-router.js'
import { MAX_KEPT_PER_OWNER, MINE_TIMEOUT_MS, createUploadStore } from './ethfs-uploads.js'
import type { StepKind, UploadFile, UploadProgress, UploadWire } from './ethfs-uploads.js'

export const ETHFS_PROVIDER_ID = 'builtin-ethfs'

const CODE = 'ETHFS_0_1'
const NET_CODE = 'ETH_NET_0_1'
const WALLET_CODE = 'ETH_0_1'
/** What `readFile` answers at most: the result limit of a call. */
const MAX_READ_BYTES = 4 * 1024 * 1024
/** The data one series carries at most: the arguments of the signing call are held to 1 MiB, with room for the fields around the data. */
const MAX_SERIES_DATA_BYTES = 960_000
/** About how large one file can be and still fit a series: base64 and the transaction around each chunk take a third more, so a file of 700,000 bytes stores and one of 720,000 does not. */
const ABOUT_SINGLE_FILE_BYTES = '700,000'
const MAX_FILES = 256
/** Calls to the Ethereum node in flight at once, for every site together: the router holds the EthFS principal to sixteen. */
const NET_IN_FLIGHT = 12
const POINTER = /^0x[0-9a-fA-F]{40}$/

export interface EthfsNodeDeps extends BuiltinEnvironment {
  /** The browser's own door of the standards router: the only way this node reaches Ethereum or the wallet. */
  readonly callInternal: StandardRouter['callInternal']
  /** Told whether each call to the Ethereum node was answered or could not be, for the row's health. */
  readonly report?: { readonly answered: () => void, readonly failed: () => void }
  /** Where a line for a report of a problem goes; the browser's own output, which orivon://report reads. */
  readonly log?: (line: string) => void
  readonly pollMs?: number
  readonly mineTimeoutMs?: number
}

/** The code each reason is told to the router as: the request's fault is `invalid`, a source that lied or could not answer is `unavailable`, a size is `limit`. */
const REFUSED_AS: Readonly<Record<RefusalReason, OrivonErrorCode>> = {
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

const unavailable = (): Error => fail('unavailable', 'no provider can answer this call now')

function codeOf (error: unknown): OrivonErrorCode | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code as OrivonErrorCode : undefined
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

export function createEthfsProvider (deps: EthfsNodeDeps): CodeProvider {
  const log = deps.log ?? ((line: string): void => { console.warn(line) })
  const gate = gateOf(NET_IN_FLIGHT)
  const uploads = createUploadStore({ now: deps.now, log, sleep: sleepOrAbort }, { ...(deps.pollMs === undefined ? {} : { pollMs: deps.pollMs }), ...(deps.mineTimeoutMs === undefined ? {} : { mineTimeoutMs: deps.mineTimeoutMs }) })

  /** One call to the Ethereum node, counted for the row's health: only a node that could not answer is a miss. */
  async function net (options: InternalCallOptions, fn: string, args: readonly unknown[]): Promise<unknown> {
    return await gate(async () => {
      try {
        const answer = await deps.callInternal(ETHFS_PRINCIPAL, NET_CODE, fn, args, options)
        deps.report?.answered()
        return answer
      } catch (error) {
        const code = codeOf(error)
        if (options.signal?.aborted !== true && (code === 'unavailable' || code === 'timeout')) deps.report?.failed()
        throw error
      }
    })
  }

  const bytes = (value: unknown): Uint8Array => {
    if (!(value instanceof Uint8Array)) throw unavailable()
    return value
  }

  function readerOver (options: InternalCallOptions): EthfsReader {
    return {
      call: async (transaction, block) => {
        const reply = await net(options, 'call', [{ to: transaction.to, data: transaction.data }, block ?? 'latest', { ccipRead: false }]) as { readonly data?: Uint8Array | null, readonly revert?: Uint8Array | null } | null
        return { data: reply?.data ?? null, revert: reply?.revert ?? null }
      },
      getCode: async (address, block) => bytes(await net(options, 'getCode', [address, block ?? 'latest'])),
      getStorageAt: async (address, slot, block) => bytes(await net(options, 'getStorageAt', [address, slot, block ?? 'latest']))
    }
  }

  /** The chain the person's node serves, which must hold the FileStore; Hoodi has none, and says so. */
  async function chainOf (options: InternalCallOptions): Promise<number> {
    const id = await net(options, 'chainId', [])
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) throw unavailable()
    if (!ETHFS_CHAIN_IDS.has(id)) throw new EthfsRefused('unsupported-chain', `${chainName(id)} has no EthFS: its FileStore is on Ethereum, Sepolia, Holesky and a few rollups`)
    return id
  }

  async function read (options: InternalCallOptions, args: readonly unknown[]): Promise<Uint8Array> {
    const target = targetOf(args[0] as string)
    const encoding = (args[1] ?? ('filename' in target ? 'uploader' : 'stored')) as 'uploader' | 'stored' | 'base64'
    await chainOf(options)
    const file = await readEthfsFile(readerOver(options), target, { via: 'storage', ...(options.signal === undefined ? {} : { signal: options.signal }) })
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

  /** What a call of the upload that outlives the call which started it is made with: the site and the tab it serves, and no deadline of that call. */
  const afterTheCall = (serves: CallContext, signal: AbortSignal): InternalCallOptions => ({
    onBehalfOf: serves.onBehalfOf ?? serves.caller,
    ...(serves.sender === undefined ? { background: true as const } : { sender: serves.sender }),
    signal
  })

  const wireFor = (serves: CallContext): UploadWire => {
    const options = (signal: AbortSignal): InternalCallOptions => afterTheCall(serves, signal)
    return {
      send: async (raw, signal) => {
        const hash = await net(options(signal), 'sendRawTransaction', [raw])
        if (typeof hash !== 'string') throw unavailable()
        return hash
      },
      receipt: async (hash, signal) => {
        const receipt = await net(options(signal), 'getTransactionReceipt', [hash]) as { readonly status?: number | null } | null
        return receipt === null ? null : { status: receipt.status ?? null }
      },
      hasCode: async (pointer, signal) => bytes(await net(options(signal), 'getCode', [pointer, 'latest'])).length > 0
    }
  }

  const ownerOf = (parties: ServedParties): string => `${parties.caller}\n${parties.onBehalfOf ?? ''}`

  /** The account that signs for the site the call serves, as the wallet spells it, on this chain: what a series holds from its sheet until its last transaction is mined. */
  async function signerOf (options: InternalCallOptions, chainId: number): Promise<string> {
    const addresses = await deps.callInternal(ETHFS_PRINCIPAL, WALLET_CODE, 'getAddresses', [], options)
    const address = Array.isArray(addresses) ? addresses[0] : undefined
    if (typeof address !== 'string' || !POINTER.test(address)) throw unavailable()
    return `${String(chainId)}:${address.toLowerCase()}`
  }

  /** A series takes the account's next nonces, so a second one signed while the first is awaiting its confirmation or being sent would take the same ones. */
  function mustBeFree (signer: string): void {
    if (!uploads.holds(signer)) return
    // The upload the person stopped cannot be stopped again, so the words that tell them to cancel it would send them to nothing.
    if (uploads.stopping(signer)) {
      const minutes = Math.max(1, Math.round((deps.mineTimeoutMs ?? MINE_TIMEOUT_MS) / 60_000))
      throw new EthfsRefused('too-large', `an upload from this account that was stopped still has a transaction waiting to be mined; try again once it is mined, in at most ${String(minutes)} minutes`)
    }
    if (uploads.unanswered(signer)) {
      const minutes = Math.max(1, Math.round((deps.mineTimeoutMs ?? MINE_TIMEOUT_MS) / 60_000))
      throw new EthfsRefused('too-large', `an upload from this account failed on a transaction the Ethereum node never answered for, and it may still be mined; try again in at most ${String(minutes)} minutes`)
    }
    throw new EthfsRefused('too-large', 'another upload from this account is being confirmed or sent, and each one takes the account\'s next transaction numbers; wait for it to end or cancel it')
  }

  /** The series, once planned: its record is made, and the person asked for it and the sending started by that record, after this call has answered. */
  async function store (parties: ServedParties, serves: CallContext, chainId: number, signer: string, files: readonly UploadFile[], transactions: readonly PlannedTransaction[], manifests: ReadonlySet<string>, single: boolean): Promise<UploadProgress> {
    const owner = ownerOf(parties)
    if (transactions.length === 0) return uploads.finished(owner, chainId, files)
    const data = transactions.reduce((sum, tx) => sum + tx.data.length, 0)
    if (data > MAX_SERIES_DATA_BYTES) {
      const carries = `${String(data)} bytes in ${String(transactions.length)} transactions, more than the ${String(MAX_SERIES_DATA_BYTES)} one series holds`
      throw new EthfsRefused('too-large', single ? `this file is too large to store here: it carries ${carries}; a file can be about ${ABOUT_SINGLE_FILE_BYTES} bytes, more when gzip shrinks it` : `storing this carries ${carries}; store the files in parts`)
    }
    // Asked again, with no wait between it and the start: a call that planned meanwhile passed the first look at the account.
    mustBeFree(signer)
    const steps = transactions.map((tx): { readonly kind: StepKind, readonly pointer: string } => ({ kind: tx.step === 'chunk' ? 'chunk' : manifests.has(tx.pointer) ? 'manifest' : 'file', pointer: tx.pointer }))
    return uploads.start(owner, {
      chainId,
      signer,
      files,
      steps,
      wire: wireFor(serves),
      sign: async (signal) => {
        const signed = await deps.callInternal(ETHFS_PRINCIPAL, WALLET_CODE, 'signTransactions', [transactions.map(signable)], afterTheCall(serves, signal))
        if (!Array.isArray(signed) || signed.length !== transactions.length || !signed.every((each) => each instanceof Uint8Array)) throw unavailable()
        return signed as Uint8Array[]
      }
    })
  }

  /** An integration working for a site is not let store: the sheet would name the site and drop the integration that asked. */
  function mustServeSite (parties: ServedParties): void {
    if (parties.onBehalfOf !== undefined && parties.onBehalfOf !== parties.caller) {
      log(`ethfs: ${parties.caller} asked to store for ${parties.onBehalfOf}; refused`)
      throw fail('denied', 'an integration cannot store files on a site\'s behalf')
    }
  }

  function mayStart (parties: ServedParties): void {
    if (uploads.kept(ownerOf(parties)) >= MAX_KEPT_PER_OWNER) throw new EthfsRefused('too-large', `${String(MAX_KEPT_PER_OWNER)} uploads are kept already; they are forgotten an hour after they end`)
  }

  const fileEntry = (filename: string, pointer: string, alreadyPublished: boolean): UploadFile => ({ filename, pointer, url: formatEthUrl(pointer), published: alreadyPublished ? 'already' : 'new' })

  async function uploadFile (parties: ServedParties, serves: CallContext, signal: AbortSignal, args: readonly unknown[]): Promise<UploadProgress> {
    const [filename, content, given] = args as [string, Uint8Array, { readonly type?: string, readonly license?: string, readonly gzip?: boolean } | undefined]
    checkFilename(filename)
    mustServeSite(parties)
    if (given?.gzip !== true && uploaderEncoding(filename).gzip) throw new EthfsRefused('bad-name', `${filename} ends in .gz, so it would be read back as gzip, which this file is not stored as: pick another name, or let Orivon compress it (gzip) and add the .gz itself`)
    mayStart(parties)
    const options: InternalCallOptions = { parent: serves, signal }
    const upload = encodeUpload(content, filename, { ...(given?.gzip === true ? { gzip: true } : {}), ...(given?.type === undefined ? {} : { type: given.type }), ...(given?.license === undefined ? {} : { license: given.license }) })
    const chainId = await chainOf(options)
    const signer = await signerOf(options, chainId)
    mustBeFree(signer)
    const plan = await planWrite(readerOver(options), { chainId, filename: upload.filename, content: upload.content, metadata: upload.metadata, signal })
    return await store(parties, serves, chainId, signer, [fileEntry(plan.filename, plan.filePointer, plan.alreadyPublished)], plan.transactions, new Set(), true)
  }

  async function uploadFolder (parties: ServedParties, serves: CallContext, signal: AbortSignal, args: readonly unknown[]): Promise<UploadProgress> {
    const [prefix, given] = args as [string, ReadonlyArray<{ readonly path: string, readonly bytes: Uint8Array, readonly type?: string }>]
    mustServeSite(parties)
    const zipped = given.find((file) => uploaderEncoding(file.path).gzip)
    if (zipped !== undefined) throw new EthfsRefused('bad-name', `${zipped.path} ends in .gz, so it would be read back as gzip, and a folder is stored without compression: rename it`)
    mayStart(parties)
    const options: InternalCallOptions = { parent: serves, signal }
    const files = given.map((file) => {
      const upload = encodeUpload(file.bytes, file.path, file.type === undefined ? {} : { type: file.type })
      return { path: file.path, content: upload.content, metadata: upload.metadata }
    })
    const chainId = await chainOf(options)
    const signer = await signerOf(options, chainId)
    mustBeFree(signer)
    const plan = await planFolder(readerOver(options), { chainId, prefix, files, signal })
    if (plan.files.length > MAX_FILES) throw new EthfsRefused('too-large', `${String(plan.files.length)} files and manifests are more than the ${String(MAX_FILES)} one upload lists`)
    const manifests = new Set(plan.files.filter((file) => file.kind === 'manifest').map((file) => file.pointer))
    return await store(parties, serves, chainId, signer, plan.files.map((file) => fileEntry(file.filename, file.pointer, file.alreadyPublished)), plan.transactions, manifests, given.length === 1)
  }

  /** What a failure is told to the router, and what a report of the problem reads in its place: the router's own wording never names the reason. */
  function refused (fn: string, error: unknown): Error {
    if (error instanceof EthfsRefused) {
      const code = REFUSED_AS[error.reason]
      if (code === 'unavailable') deps.report?.failed()
      log(`ethfs: ${fn} refused as ${code} (${error.reason}): ${error.message.slice(0, 200)}`)
      return fail(code, error.message)
    }
    const code = codeOf(error) ?? 'unavailable'
    log(`ethfs: ${fn} failed as ${code}`)
    return fail(code, 'the call failed')
  }

  return {
    id: ETHFS_PROVIDER_ID,
    name: 'EthFS',
    where: 'through your Ethereum node',
    codes: [CODE],
    async call (code, fn, args, context) {
      if (code !== CODE) throw unavailable()
      const parties = servedForHost(deps, context)
      // The nested calls serve whoever the chain began with and the tab that asked, so the Ethereum node follows the route of that site and the
      // sheet opens on that tab.
      const serves: CallContext = { caller: parties.caller, onBehalfOf: parties.onBehalfOf ?? parties.caller, ...(parties.sender === undefined ? {} : { sender: parties.sender }), depth: context.depth, deadlineAt: context.deadlineAt }
      const options: InternalCallOptions = { parent: serves, signal: context.signal }
      try {
        switch (fn) {
          case 'fileExists':
          case 'pointerOf': {
            const filename = args[0] as string
            checkFilename(filename)
            await chainOf(options)
            const pointer = await lookupPointer(readerOver(options), filename, { via: 'storage' })
            return fn === 'pointerOf' ? pointer ?? null : pointer !== undefined
          }
          case 'readFile': return await read(options, args)
          case 'uploadFile': return await uploadFile(parties, serves, context.signal, args)
          case 'uploadFolder': return await uploadFolder(parties, serves, context.signal, args)
          case 'uploadStatus': {
            const progress = uploads.status(ownerOf(parties), args[0] as string)
            if (progress === undefined) throw new EthfsRefused('not-found', 'no upload has this id')
            return progress
          }
          case 'uploadCancel': {
            const stopped = uploads.cancel(ownerOf(parties), args[0] as string)
            if (stopped === undefined) throw new EthfsRefused('not-found', 'no upload has this id')
            return stopped
          }
          default: throw unavailable()
        }
      } catch (error) {
        if (context.signal.aborted) throw error
        throw refused(fn, error)
      }
    }
  }
}
