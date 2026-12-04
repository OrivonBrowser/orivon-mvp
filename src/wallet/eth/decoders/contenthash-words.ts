// How a contenthash reads to a person: the address it holds, `none` when it is empty, or the start of its bytes when it is no address of the three kinds the browser
// spells. Shared by the reader of a name-system declaration's calls and the reader of a resolver's own `setContenthash`. Pure; noble and its siblings only.
import { bytesToHex } from '@noble/hashes/utils.js'
import { spellContenthash } from '../eth-contenthash.js'

const MAX_UNREADABLE_SHOWN = 24

/** How a contenthash reads: its address, `none` for an empty one, or the start of its bytes for one that is not an address of the three kinds. */
export function wordsOf (value: Uint8Array): { readonly text: string, readonly address: string | null } {
  if (value.length === 0) return { text: 'none', address: null }
  const address = spellContenthash(value)
  if (address !== null) return { text: address, address }
  const shown = bytesToHex(value.subarray(0, MAX_UNREADABLE_SHOWN))
  return { text: `a value the browser cannot read (0x${shown}${value.length > MAX_UNREADABLE_SHOWN ? '...' : ''})`, address: null }
}
