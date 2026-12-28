// Answers recorded from Ethereum mainnet (block 26393564) for the small calls of four contracts: one in each resolve mode, and the
// calls a page of each makes. A key is `<contract in lower case>:<calldata hex>`; a value is `d:` and the data returned, or `r:` and the
// data the call reverted with. They let the tests run the client against what real contracts answer, with no network.

import { fromHex, toHex } from '../bytes.js'
import { ChainError } from '../chain.js'
import type { Web3Chain } from '../chain.js'

export const MAINNET_BLOCK = 26_393_564

/** A contract in resource-request mode that serves a page and answers an unknown path with a 404. */
export const RESOURCE_SITE = '0x2b51A751d3c7d3554E28DC72C3b032E5f56Aa656'
/** A contract in manual mode whose every page is `404`. */
export const MANUAL_SITE = '0x9A595bc28F1c40ab96247E8157A2b0A6762E7543'
/** A token contract in auto mode: it reverts when asked for its resolve mode. */
export const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
/** A contract in auto mode that answers nothing when asked for its resolve mode. */
export const TILES = '0xA5aFC9fE76a28fB12C60954Ed6e2e5f8ceF64Ff2'

const RECORDED: Readonly<Record<string, string>> = {
  '0x2b51a751d3c7d3554e28dc72c3b032e5f56aa656:1374c460000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000000578787878780000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000': 'd:00000000000000000000000000000000000000000000000000000000000001940000000000000000000000000000000000000000000000000000000000000060000000000000000000000000000000000000000000000000000000000000008000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000',
  '0x2b51a751d3c7d3554e28dc72c3b032e5f56aa656:dd473fae': 'd:3532313900000000000000000000000000000000000000000000000000000000',
  '0x9a595bc28f1c40ab96247e8157a2b0a6762e7543:2f6c616c616c61': 'd:000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000000033430340000000000000000000000000000000000000000000000000000000000',
  '0x9a595bc28f1c40ab96247e8157a2b0a6762e7543:dd473fae': 'd:6d616e75616c0000000000000000000000000000000000000000000000000000',
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48:70a08231000000000000000000000000d8da6bf26964af9d7eed9e03e53415d37aa96045': 'd:000000000000000000000000000000000000000000000000000000000256063c',
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48:dd473fae': 'r:',
  '0xa5afc9fe76a28fb12c60954ed6e2e5f8cef64ff2:d55dd04300000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000032': 'd:00000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000024',
  '0xa5afc9fe76a28fb12c60954ed6e2e5f8cef64ff2:dd473fae': 'd:',
}

const CONTRACTS = new Set([RESOURCE_SITE, MANUAL_SITE, TOKEN, TILES].map((address) => address.toLowerCase()))

/** A chain that answers the recorded calls and nothing else. */
export function recordedChain (): Web3Chain & { readonly asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    block: () => Promise.resolve(MAINNET_BLOCK),
    getCode: ({ address }) => Promise.resolve(CONTRACTS.has(address.toLowerCase()) ? Uint8Array.of(0x60, 0x80) : new Uint8Array(0)),
    call: ({ to, data }) => {
      const key = `${to.toLowerCase()}:${toHex(data)}`
      asked.push(key)
      const recorded = RECORDED[key]
      if (recorded === undefined) return Promise.reject(new ChainError('unavailable', `no recorded answer for ${key}`))
      const bytes = fromHex(recorded.slice(2))
      return Promise.resolve(recorded.startsWith('d:') ? { data: bytes } : { revert: bytes })
    }
  }
}
