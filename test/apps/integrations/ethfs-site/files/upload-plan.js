// What an upload would store and what it would cost, worked out before anything is asked of the browser: the files as the web
// uploader would write them (base64, gzipped first when asked), the address each will have (a pointer commits to its bytes, so it is
// known in advance), the transactions and the gas. The chain is taken to hold nothing, which is the most it can cost; a chunk it
// already holds is not sent, and the confirmation the browser draws shows the series that is. Pure: the library does the planning.

import { DEFAULT_LIMITS, EthfsRefused, encodeUpload, inFolder, planFolder, planWrite, MAX_PLAN_TRANSACTIONS, checkFilename } from './library/ethfs-library.js'

/**
 * What ETHFS_0_1 takes in one call: a file of at most 1,000,000 bytes, a call of at most 1 MiB, a series of at most this much transaction data and files.
 * The series is what holds a single file to about 700,000 bytes: base64 and the transaction around each chunk take a third more (700,000 fits, 720,000 does not).
 */
export const SEND_LIMITS = Object.freeze({ fileBytes: 1_000_000, storedFileBytes: 700_000, callBytes: 1_000_000, seriesDataBytes: 960_000, folderFiles: 256, transactions: MAX_PLAN_TRANSACTIONS })

/** A chain that holds nothing: every name is free and every chunk is new. */
const EMPTY_CHAIN = {
  call: async () => ({ data: new Uint8Array(32) }),
  getCode: async () => new Uint8Array(0),
  getStorageAt: async () => new Uint8Array(32)
}

/**
 * @typedef {{ path: string, bytes: Uint8Array, type: string }} Pick
 * @typedef {{ filename: string, pointer: string, kind: 'file' | 'manifest', stored: number }} PlannedName
 * @typedef {{
 *   ok: true, mode: 'file' | 'folder', prefix: string, files: PlannedName[],
 *   transactions: number, chunks: number, gas: number, dataBytes: number, originalBytes: number
 * } | { ok: false, problems: string[] }} Plan
 */

/** A picked path made into the `/`-separated path a folder keeps: no leading slash, no backslash. @param {string} path */
export function cleanPath (path) {
  return path.replace(/\\/g, '/').replace(/^\/+/, '')
}

/** The folder a pick sits in, taken off its path, when every pick shares the same first segment. @param {readonly Pick[]} picks */
export function commonFolder (picks) {
  const first = picks[0]?.path.split('/')
  if (first === undefined || first.length < 2) return null
  const top = first[0]
  return picks.every((pick) => pick.path.startsWith(`${top}/`)) ? top : null
}

/** @param {readonly Pick[]} picks @param {string | null} folder  @returns {Pick[]} the picks with the folder's name taken off */
export function relativeTo (picks, folder) {
  if (folder === null) return [...picks]
  return picks.map((pick) => ({ ...pick, path: pick.path.slice(folder.length + 1) }))
}

/** @param {unknown} error @returns {string} */
function words (error) {
  if (error instanceof EthfsRefused) return error.message
  throw error
}

/** The most problems of single files that are listed; the rest are counted. */
const SHOWN_PROBLEMS = 6

/**
 * What the sizes of the files alone rule out, so that a pick can be refused before any of it is read into memory.
 * @param {ReadonlyArray<{ path: string, size: number }>} files
 * @param {'file' | 'folder'} mode
 * @returns {string[]}
 */
export function sizeProblems (files, mode) {
  /** @type {string[]} */
  const problems = []
  let ofFiles = 0
  for (const { path, size } of files) {
    const problem = size === 0
      ? `${path} is empty, and EthFS cannot keep an empty file.`
      : size > SEND_LIMITS.fileBytes ? `${path} is ${size.toLocaleString('en-US')} bytes, more than the ${SEND_LIMITS.fileBytes.toLocaleString('en-US')} one file is sent with.` : null
    if (problem === null) continue
    if (ofFiles < SHOWN_PROBLEMS) problems.push(problem)
    ofFiles += 1
  }
  if (ofFiles > SHOWN_PROBLEMS) problems.push(`${ofFiles - SHOWN_PROBLEMS} more files cannot be kept either.`)
  const total = files.reduce((sum, file) => sum + file.size, 0)
  if (total > SEND_LIMITS.callBytes) problems.push(`Together the files are ${total.toLocaleString('en-US')} bytes, more than the ${SEND_LIMITS.callBytes.toLocaleString('en-US')} one upload is sent with. Upload them in parts.`)
  if (mode === 'folder' && files.length > SEND_LIMITS.folderFiles) problems.push(`${files.length} files are more than the ${SEND_LIMITS.folderFiles} one folder holds.`)
  return problems
}

/**
 * @param {{ picks: readonly Pick[], mode: 'file' | 'folder', name: string, gzip?: boolean }} request
 *   `name`: the filename of a single file, or the folder's name for a folder
 * @returns {Promise<Plan>}
 */
export async function planUpload ({ picks, mode, name, gzip = false }) {
  if (picks.length === 0) return { ok: false, problems: ['Choose a file or a folder.'] }
  const originalBytes = picks.reduce((sum, pick) => sum + pick.bytes.length, 0)
  const problems = sizeProblems(picks.map((pick) => ({ path: pick.path, size: pick.bytes.length })), mode)
  // The browser reads a name ending in .gz as gzip, so it stores one only for a file it compresses itself, which adds the .gz.
  if (mode === 'file' && !gzip && name.endsWith('.gz')) problems.push(`${name} ends in .gz, so it would be read back as gzip, which this file is not stored as. Choose another name, or tick the gzip box, which compresses the file and adds the .gz itself.`)
  if (mode === 'folder') for (const pick of picks) if (pick.path.endsWith('.gz')) problems.push(`${pick.path} ends in .gz, so it would be read back as gzip, and a folder is stored without compression. Rename it.`)
  if (problems.length > 0) return { ok: false, problems }

  try {
    if (mode === 'file') {
      const pick = picks[0]
      if (pick === undefined || picks.length !== 1) return { ok: false, problems: ['One file at a time, or a folder.'] }
      checkFilename(name)
      const upload = encodeUpload(pick.bytes, name, { gzip, ...(pick.type === '' ? {} : { type: pick.type }) })
      const plan = await planWrite(EMPTY_CHAIN, { chainId: 1, filename: upload.filename, content: upload.content, metadata: upload.metadata })
      return summary('file', upload.filename, [{ filename: plan.filename, pointer: plan.filePointer, kind: 'file', stored: plan.size }], plan.transactions, originalBytes, true)
    }
    inFolder(name, 'x')
    const files = picks.map((pick) => {
      const upload = encodeUpload(pick.bytes, pick.path, pick.type === '' ? {} : { type: pick.type })
      return { path: pick.path, content: upload.content, metadata: upload.metadata }
    })
    const plan = await planFolder(EMPTY_CHAIN, { chainId: 1, prefix: name, files })
    const sizes = new Map(files.map((file) => [`${name}/${file.path}`, file.content.length]))
    return summary('folder', name, plan.files.map((file) => ({ filename: file.filename, pointer: file.pointer, kind: file.kind, stored: sizes.get(file.filename) ?? 0 })), plan.transactions, originalBytes, picks.length === 1)
  } catch (error) {
    return { ok: false, problems: [words(error)] }
  }
}

/**
 * @param {'file' | 'folder'} mode @param {string} prefix @param {PlannedName[]} files
 * @param {ReadonlyArray<{ step: string, data: Uint8Array, estimatedGas: number }>} transactions
 * @param {number} originalBytes
 * @param {boolean} single whether one file is all that is stored, which no division into parts can make smaller
 * @returns {Plan}
 */
function summary (mode, prefix, files, transactions, originalBytes, single) {
  const dataBytes = transactions.reduce((sum, tx) => sum + tx.data.length, 0)
  if (dataBytes > SEND_LIMITS.seriesDataBytes) {
    const carries = `${dataBytes.toLocaleString('en-US')} bytes of transaction data, more than the ${SEND_LIMITS.seriesDataBytes.toLocaleString('en-US')} one series holds`
    return { ok: false, problems: [single ? `This file is too large to store here: it carries ${carries}. A file can be about ${SEND_LIMITS.storedFileBytes.toLocaleString('en-US')} bytes, more when gzip shrinks it.` : `Storing this carries ${carries}. Upload the files in parts.`] }
  }
  return {
    ok: true,
    mode,
    prefix,
    files,
    transactions: transactions.length,
    chunks: transactions.filter((tx) => tx.step === 'chunk').length,
    gas: transactions.reduce((sum, tx) => sum + tx.estimatedGas, 0),
    dataBytes,
    originalBytes
  }
}

export { DEFAULT_LIMITS }
