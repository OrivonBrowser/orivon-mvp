// ETHFS_0_1 as a page can answer it: the reads. A file is read from the FileStore through the browser's Ethereum node
// (ETH_NET_0_1), every chunk held against the address that names it by the same library the browser's own EthFS runs, and its
// stored text is returned with the wrapping undone as the caller asked. Storing is not here: a series of transactions is signed
// only by the EthFS built into the browser, which shows the person the whole series once, so these functions refuse and say so.

import { ETHFS_CHAIN_IDS, EthfsRefused, checkFilename, decodeStored, lookupPointer, parseEthUrl, readEthfsFile, uploaderEncoding } from '../library/ethfs-library.js'

const NET = 'ETH_NET_0_1'
/** What `readFile` answers at most: the result limit of a call. */
const MAX_READ_BYTES = 4 * 1024 * 1024
const POINTER = /^0x[0-9a-fA-F]{40}$/

/** The code each reason is told to the browser as: the request's fault is `invalid`, a source that lied or could not answer is `unavailable`, a size is `limit`. */
const REFUSED_AS = {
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

/** @param {string} code @param {string} message */
function refuse (code, message) {
  return Object.assign(new Error(message), { code })
}

/** @param {unknown} value @returns {Uint8Array} */
function bytes (value) {
  if (!(value instanceof Uint8Array)) throw refuse('unavailable', 'the Ethereum node answered something else than bytes')
  return value
}

/** @param {unknown} error */
function told (error) {
  if (error instanceof EthfsRefused) return refuse(REFUSED_AS[error.reason] ?? 'unavailable', error.message)
  return error
}

/** @param {string} text @returns {{ filename: string } | { pointer: string }} */
function targetOf (text) {
  if (text.startsWith('eth://')) {
    const pointer = parseEthUrl(text)
    if (pointer === undefined) throw new EthfsRefused('bad-name', 'an eth:// address is eth:// and a pointer, 0x and 40 hexadecimal digits')
    return { pointer }
  }
  if (POINTER.test(text)) return { pointer: text.toLowerCase() }
  checkFilename(text)
  return { filename: text }
}

const WRITE_REFUSED = 'This copy of EthFS reads files. Storing them needs the EthFS built into Orivon, which asks you once for the whole series of transactions.'

/**
 * @typedef {(context: any, ...args: any[]) => Promise<any>} Answer
 * @typedef {{ fileExists: Answer, pointerOf: Answer, readFile: Answer, uploadFile: Answer, uploadFolder: Answer, uploadStatus: Answer, uploadCancel: Answer }} EthfsService
 */

/**
 * The functions of ETHFS_0_1 that this page answers, each taking the call's context and then the arguments the standard defines.
 * @returns {EthfsService}
 */
export function createService () {
  /** @param {any} context */
  async function net (context) {
    const handle = await context.use(NET, { groups: ['read'] })
    if (handle === null) throw refuse('unavailable', 'no Ethereum node can be asked')
    return handle
  }

  /** @param {any} handle @param {AbortSignal | undefined} signal */
  function readerOver (handle, signal) {
    return {
      call: async (/** @type {{ to: string, data: Uint8Array }} */ transaction, /** @type {string | undefined} */ block) => {
        signal?.throwIfAborted()
        const reply = await handle.call({ to: transaction.to, data: transaction.data }, block ?? 'latest', { ccipRead: false })
        return { data: reply?.data ?? null, revert: reply?.revert ?? null }
      },
      getCode: async (/** @type {string} */ address, /** @type {string | undefined} */ block) => {
        signal?.throwIfAborted()
        return bytes(await handle.getCode(address, block ?? 'latest'))
      },
      getStorageAt: async (/** @type {string} */ address, /** @type {string} */ slot, /** @type {string | undefined} */ block) => {
        signal?.throwIfAborted()
        return bytes(await handle.getStorageAt(address, slot, block ?? 'latest'))
      }
    }
  }

  /** The chain the person's node serves, which must hold the FileStore. @param {any} handle */
  async function checkChain (handle) {
    const id = await handle.chainId()
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) throw refuse('unavailable', 'the Ethereum node did not say which chain it serves')
    if (!ETHFS_CHAIN_IDS.has(id)) throw new EthfsRefused('unsupported-chain', `chain ${id} has no EthFS: its FileStore is on Ethereum, Sepolia, Holesky and a few rollups`)
  }

  /** @template T @param {() => Promise<T>} work @returns {Promise<T>} */
  async function guarded (work) {
    try {
      return await work()
    } catch (error) {
      throw told(error)
    }
  }

  /** @param {any} context @param {string} filename */
  async function pointerOf (context, filename) {
    return await guarded(async () => {
      checkFilename(filename)
      const handle = await net(context)
      await checkChain(handle)
      return await lookupPointer(readerOver(handle, context.signal), filename, { via: 'storage' }) ?? null
    })
  }

  return {
    fileExists: async (context, filename) => (await pointerOf(context, filename)) !== null,
    pointerOf,
    readFile: async (context, text, given) => await guarded(async () => {
      const target = targetOf(text)
      const encoding = given ?? ('filename' in target ? 'uploader' : 'stored')
      const handle = await net(context)
      await checkChain(handle)
      const file = await readEthfsFile(readerOver(handle, context.signal), target, { via: 'storage', signal: context.signal })
      if (encoding === 'stored') {
        if (file.bytes.length > MAX_READ_BYTES) throw new EthfsRefused('too-large', `the file is ${file.bytes.length} bytes, more than a call answers`)
        return file.bytes
      }
      const wrapping = encoding === 'uploader' && 'filename' in target ? uploaderEncoding(target.filename) : { base64: true, gzip: false }
      const decoded = decodeStored(file.bytes, wrapping, MAX_READ_BYTES)
      // Only gunzip is bounded by the limit above: base64 alone turns 6 MiB of stored text into more than a call answers.
      if (decoded.length > MAX_READ_BYTES) throw new EthfsRefused('too-large', `the file is ${decoded.length} bytes once its wrapping is undone, more than a call answers`)
      return decoded
    }),
    uploadFile: async () => { throw refuse('unavailable', WRITE_REFUSED) },
    uploadFolder: async () => { throw refuse('unavailable', WRITE_REFUSED) },
    uploadStatus: async () => { throw refuse('invalid', 'no upload has this id') },
    uploadCancel: async () => { throw refuse('invalid', 'no upload has this id') }
  }
}
