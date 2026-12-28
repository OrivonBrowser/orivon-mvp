// Reads the two calls that store a file on EthFS: the Safe Singleton Factory creating a data contract that holds one chunk of the file, and the
// FileStore creating the File that lists the chunks under a filename. Only the contracts pinned for the chain are read, and only the canonical
// encoding the library writes; every other spelling reads as an unknown call. Pure, and imports nothing but noble and its siblings, because
// the main process loads it as a decoder.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { chainName } from '../eth-known.js'
import { quoted, shortAddress } from '../eth-facts.js'
import type { EthReading, FactRow } from '../eth-facts.js'

/** EIP-55. The same address on every chain that has the contract. */
export const ETHFS_FILE_STORE = '0xFe1411d6864592549AdE050215482e4385dFa0FB'
/** EIP-55. The CREATE2 deployer of every data contract, on every chain. */
export const ETHFS_FACTORY = '0x914d7Fec6aaC8cd542e72Bca78B30650d45643d7'
/** Chains the FileStore is deployed on: Ethereum, Sepolia, Holesky, Base, Optimism and their test networks, Shape and Zora. */
export const ETHFS_CHAINS: ReadonlySet<bigint> = new Set([1n, 11155111n, 17000n, 8453n, 84532n, 10n, 11155420n, 360n, 11011n, 7777777n, 999999999n])

/** `bytes32("EthFS")`, the salt of every data contract. */
const SALT = new Uint8Array(32)
SALT.set(new TextEncoder().encode('EthFS'))
/** The constructor of a data contract after its length field: it copies the rest of the creation code as the contract's code, behind a STOP byte. */
const CONSTRUCTOR_TAIL = Uint8Array.from([0x80, 0x60, 0x0a, 0x3d, 0x39, 0x3d, 0xf3, 0x00])
const CONSTRUCTOR_BYTES = 11
const WORD = 32
const ADDRESS_BYTES = 20
const MAX_NAME_BYTES = 1024
const MAX_METADATA_BYTES = 4096
/** The most chunks a File lists. */
const MAX_POINTERS = 254

/** The two ways to create a File from chunks that this reader matches, without and with metadata. */
export const ETHFS_CREATE_SIGNATURES = ['createFileFromPointers(string,address[])', 'createFileFromPointers(string,address[],bytes)'] as const

const selector = (signature: string): string => bytesToHex(keccak_256(new TextEncoder().encode(signature)).subarray(0, 4))
const CREATE_PLAIN = selector(ETHFS_CREATE_SIGNATURES[0])
const CREATE_WITH_METADATA = selector(ETHFS_CREATE_SIGNATURES[1])

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
const equal = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

function wordAt (data: Uint8Array, at: number): number | null {
  if (at < 0 || at + WORD > data.length) return null
  for (let i = 0; i < WORD - 4; i++) if (data[at + i] !== 0) return null
  return ((data[at + WORD - 4] as number) * 2 ** 24) + ((data[at + WORD - 3] as number) << 16) + ((data[at + WORD - 2] as number) << 8) + (data[at + WORD - 1] as number)
}

const padded = (length: number): number => Math.ceil(length / WORD) * WORD

/** A dynamic `bytes`/`string` at `offset`: its length word, its content, and zero padding to the word. */
function dynamicBytes (data: Uint8Array, offset: number): { bytes: Uint8Array, end: number } | null {
  const length = wordAt(data, offset)
  if (length === null) return null
  const start = offset + WORD
  const end = start + padded(length)
  if (end > data.length) return null
  for (let i = start + length; i < end; i++) if (data[i] !== 0) return null
  return { bytes: data.subarray(start, start + length), end }
}

interface FileCall {
  readonly filename: string
  readonly chunks: number
  readonly metadataBytes: number | null
}

/** `createFileFromPointers(filename, pointers[, metadata])` in the one layout abi.encode gives: heads, then the string, the array, the bytes, each padded. */
export function parseCreateFile (calldata: Uint8Array): FileCall | null {
  const head = bytesToHex(calldata.subarray(0, 4))
  const withMetadata = head === CREATE_WITH_METADATA
  if (!withMetadata && head !== CREATE_PLAIN) return null
  const data = calldata.subarray(4)
  const heads = withMetadata ? 3 : 2
  if (wordAt(data, 0) !== heads * WORD) return null
  const nameEnd = (() => {
    const name = dynamicBytes(data, heads * WORD)
    return name === null || name.bytes.length === 0 || name.bytes.length > MAX_NAME_BYTES ? null : { name: name.bytes, end: name.end }
  })()
  if (nameEnd === null) return null
  if (wordAt(data, WORD) !== nameEnd.end) return null
  const count = wordAt(data, nameEnd.end)
  if (count === null || count === 0 || count > MAX_POINTERS) return null
  let at = nameEnd.end + WORD
  for (let i = 0; i < count; i++, at += WORD) {
    for (let j = 0; j < WORD - ADDRESS_BYTES; j++) if (data[at + j] !== 0) return null
    if (at + WORD > data.length) return null
  }
  let metadataBytes: number | null = null
  if (withMetadata) {
    if (wordAt(data, 2 * WORD) !== at) return null
    const metadata = dynamicBytes(data, at)
    if (metadata === null || metadata.bytes.length > MAX_METADATA_BYTES) return null
    metadataBytes = metadata.bytes.length
    at = metadata.end
  }
  if (at !== data.length) return null
  let filename: string
  try {
    filename = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(nameEnd.name)
  } catch {
    return null
  }
  return { filename, chunks: count, metadataBytes }
}

/** The bytes of a chunk when `calldata` is the factory call that creates the data contract for it: the salt, then the data contract's creation code. */
export function parseChunkCreation (calldata: Uint8Array): number | null {
  if (calldata.length < WORD + CONSTRUCTOR_BYTES + 1 || !equal(calldata.subarray(0, WORD), SALT)) return null
  const initcode = calldata.subarray(WORD)
  if (initcode[0] !== 0x61 || !equal(initcode.subarray(3, CONSTRUCTOR_BYTES), CONSTRUCTOR_TAIL)) return null
  const size = ((initcode[1] as number) << 8) + (initcode[2] as number)
  return size === initcode.length - 10 ? initcode.length - CONSTRUCTOR_BYTES : null
}

/**
 * The address the data contract is created at when `calldata` is the factory call that creates it (`parseChunkCreation` reads it), lower-case: the CREATE2 address of the factory, the
 * salt and the creation code, so it commits to the bytes. Null for any other calldata.
 */
export function chunkPointerOf (calldata: Uint8Array): string | null {
  if (parseChunkCreation(calldata) === null) return null
  const preimage = new Uint8Array(1 + ADDRESS_BYTES + WORD + WORD)
  preimage[0] = 0xff
  preimage.set(hexToBytes(ETHFS_FACTORY.slice(2)), 1)
  preimage.set(calldata.subarray(0, WORD), 1 + ADDRESS_BYTES)
  preimage.set(keccak_256(calldata.subarray(WORD)), 1 + ADDRESS_BYTES + WORD)
  return `0x${bytesToHex(keccak_256(preimage).subarray(12))}`
}

/** The call to the FileStore or the factory, read as the step of storing a file; null for every other call, to these contracts or any other. */
export function readEthfsCall (contract: string, chainId: bigint, data: Uint8Array, value: bigint): EthReading | null {
  if (value !== 0n || !ETHFS_CHAINS.has(chainId)) return null
  const network: FactRow = { label: 'Network', value: chainName(chainId) }
  if (same(contract, ETHFS_FILE_STORE)) {
    const call = parseCreateFile(data)
    if (call === null) return null
    const rows: FactRow[] = [network, { label: 'File', value: quoted(call.filename, 160) }, { label: 'Chunks', value: call.chunks.toString() }, { label: 'To', value: `${ETHFS_FILE_STORE} (EthFS FileStore)` }]
    return { kind: 'contract-call', headline: `Create the EthFS file ${quoted(call.filename, 60)} from ${call.chunks.toString()} chunk${call.chunks === 1 ? '' : 's'}`, rows, warnings: [], contract: ETHFS_FILE_STORE }
  }
  if (same(contract, ETHFS_FACTORY)) {
    const size = parseChunkCreation(data)
    if (size === null) return null
    const rows: FactRow[] = [network, { label: 'Chunk', value: `${size.toString()} bytes` }, { label: 'To', value: `${ETHFS_FACTORY} (Safe Singleton Factory)` }]
    return { kind: 'contract-call', headline: `Store a chunk of ${size.toString()} bytes for an EthFS file (${shortAddress(ETHFS_FACTORY)})`, rows, warnings: [], contract: ETHFS_FACTORY }
  }
  return null
}
