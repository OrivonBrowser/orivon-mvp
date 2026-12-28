// A FlatDirectory (ERC-5018) written as a function from calldata to an answer, for the specs that read a file from EthStorage: a file in blob mode
// reverts the directory's own manual-mode read, and the directory answers what it holds about the file (its mode, size, number of pieces and the
// hash of each). Names are the file names as text.
import { decode } from '../../abi-decode.js'
import { encode, selector } from '../../abi.js'
import { toHex, utf8 } from '../../bytes.js'
import type { Answer, Contract } from '../../tests/chain.test-helpers.js'
import { withMode } from '../../tests/synthetic.test-helpers.js'
import { BLOB_REVERT } from '../files.js'

export interface BlobFile {
  /** The size in bytes the directory reports. */
  readonly size: number
  /** The 24 bytes it holds for each piece; `getChunkHash` answers them padded to 32. */
  readonly held: readonly Uint8Array[]
  /** In calldata mode a file is read like any manual page. Default: blob mode. */
  readonly mode?: 1 | 2
}

export interface FlatDirectoryOptions {
  readonly files: Readonly<Record<string, BlobFile>>
  readonly defaultFile?: string
  /** A directory without `getChunkHashesBatch`, asked piece by piece. */
  readonly noBatch?: boolean
}

const sel = (signature: string): string => toHex(selector(signature))
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const padded = (hash: Uint8Array): Uint8Array => Uint8Array.of(...hash, ...new Uint8Array(32 - hash.length))
const revert = (): Answer => ({ revert: Uint8Array.from(Buffer.from(`${BLOB_REVERT}${'00'.repeat(28)}`, 'hex')) })

/** The signatures asked of the directory, in order, so a spec can say what was and was not asked. */
export function flatDirectory (options: FlatDirectoryOptions, seen: string[] = []): Contract {
  const file = (name: Uint8Array): BlobFile | undefined => options.files[text(name)]
  return withMode('manual', (data): Answer | Uint8Array => {
    const head = toHex(data.subarray(0, 4))
    const args = data.subarray(4)
    if (head === sel('defaultFile()')) {
      seen.push('defaultFile()')
      return encode(['bytes'], [utf8(options.defaultFile ?? '')])
    }
    if (head === sel('getStorageMode(bytes)')) {
      seen.push('getStorageMode(bytes)')
      const found = file(decode(['bytes'], args)[0] as Uint8Array)
      return found === undefined ? { revert: new Uint8Array(0) } : encode(['uint8'], [found.mode ?? 2])
    }
    if (head === sel('size(bytes)')) {
      seen.push('size(bytes)')
      const found = file(decode(['bytes'], args)[0] as Uint8Array)
      return found === undefined ? { revert: new Uint8Array(0) } : encode(['uint256', 'uint256'], [found.size, found.held.length])
    }
    if (head === sel('getChunkHashesBatch((bytes,uint256[])[])')) {
      seen.push('getChunkHashesBatch')
      if (options.noBatch === true) return { revert: new Uint8Array(0) }
      const [[request]] = decode(['(bytes,uint256[])[]'], args) as [[[Uint8Array, bigint[]]]]
      const found = file(request[0])
      if (found === undefined) return { revert: new Uint8Array(0) }
      return encode(['bytes32[]'], [request[1].map((id) => padded(found.held[Number(id)] ?? new Uint8Array(24)))])
    }
    if (head === sel('getChunkHash(bytes,uint256)')) {
      seen.push('getChunkHash')
      const [name, id] = decode(['bytes', 'uint256'], args) as [Uint8Array, bigint]
      const hash = file(name)?.held[Number(id)]
      return hash === undefined ? { revert: new Uint8Array(0) } : encode(['bytes32'], [padded(hash)])
    }
    const path = text(data)
    const name = utf8(path.replace(/^\//, '') + (path.endsWith('/') ? options.defaultFile ?? '' : ''))
    const found = file(name)
    seen.push(`read ${text(data)}`)
    return found === undefined || found.mode === 1 ? { revert: new Uint8Array(0) } : revert()
  })
}
