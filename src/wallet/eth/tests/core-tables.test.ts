// Core judges by literal lists in src/trust/ so that it imports no coin library; each is held here to the readers it comes from, so a reader added
// or moved without its row in core fails.
import { describe, expect, it } from 'vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { CLAIMED_SELECTORS as CORE_SELECTORS, PINNED_CONTRACTS as CORE_PINS } from '../../../trust/claimed-calls.js'
import * as evm from '../../../trust/evm-address.js'
import * as core from '../../../trust/payment-pins.js'
import { parseAddress, toChecksumAddress } from '../../sign-payloads/eth-address.js'
import { CLAIMED_SELECTORS, PINNED_CONTRACTS } from '../claimed-selectors.js'
import { PERMIT2 } from '../eth-known.js'
import { MULTICALL3, TRANSFER_TOPIC } from '../eth-token-calls.js'
import { decodeApprove, encodeApprove } from '../thorchain-calls.js'
import { HOODI_CHAIN_ID, MAINNET_CHAIN_ID, PINNED_TOKENS, SEPOLIA_CHAIN_ID } from '../tokens.js'

describe('the lists core holds as literals', () => {
  it('claims every selector the readers claim and no other', () => {
    expect([...CORE_SELECTORS].sort()).toEqual([...CLAIMED_SELECTORS].sort())
  })

  it('pins every contract the readers pin and no other', () => {
    expect([...CORE_PINS].sort()).toEqual(PINNED_CONTRACTS.map((pin) => pin.address).sort())
  })

  it('holds the addresses, words and chain ids of a payment as the library spells them', () => {
    expect([core.PERMIT2, core.MULTICALL3, core.TRANSFER_TOPIC]).toEqual([PERMIT2, MULTICALL3, TRANSFER_TOPIC])
    expect([core.MAINNET_CHAIN_ID, core.SEPOLIA_CHAIN_ID, core.HOODI_CHAIN_ID]).toEqual([MAINNET_CHAIN_ID, SEPOLIA_CHAIN_ID, HOODI_CHAIN_ID])
    expect([...core.TOKEN_CONTRACTS].sort()).toEqual([...new Set(PINNED_TOKENS.map((token) => token.contract.toLowerCase()))].sort())
  })

  it('reads an approval as the library does', () => {
    const data = encodeApprove(PERMIT2, 12345n)
    const bytes = typeof data === 'string' ? hexToBytes(data.slice(2)) : data
    const dirty = bytes.slice()
    dirty[5] = 1
    for (const sample of [bytes, dirty, bytes.slice(0, 67), new Uint8Array(68)]) expect(core.decodeApprove(sample), bytesToHex(sample)).toEqual(decodeApprove(sample))
    expect(core.decodeApprove(bytes)).not.toBeNull()
  })

  it('spells and reads an address as the library does', () => {
    const text = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
    for (const sample of [text, text.toLowerCase(), `0x${text.slice(2).toUpperCase()}`, text.replace('a', 'A'), text.slice(0, -1), 7]) expect(evm.parseAddress(sample), String(sample)).toEqual(parseAddress(sample))
    expect(evm.parseAddress(text.replace('a', 'A'))).toBeNull()
    expect(evm.toChecksumAddress(hexToBytes(text.slice(2)))).toBe(toChecksumAddress(hexToBytes(text.slice(2))))
  })
})
