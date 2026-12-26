import type { Log } from '../../../src/packages/og/integration/chain.js'
import { idTopic } from '../../../src/packages/og/integration/freshness.js'
import { keyOf, ogNameFromHost } from '../../../src/packages/og/integration/name.js'
import { DEPLOY_BLOCKS, TOPICS, WRAPPER } from '../../../src/packages/og/integration/pins.js'
import type { CutChain } from './rpc.js'

// What more than one part of the cut asks about one name: the text a 32-byte key stands for, and the 2022 wrapper's moves of its token.

/** A 32-byte key as text: its bytes up to the zeros that pad them, or null when they are not UTF-8. */
export function textOfKey (key: string): string | null {
  const bytes = key.slice(2).replace(/(?:00)+$/, '')
  if (bytes.length === 0 || bytes.length % 2 !== 0) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes.match(/../g) ?? [], (pair) => parseInt(pair, 16)))
  } catch {
    return null
  }
}

/**
 * The label a registry key stands for. Null for a key that is not `keyOf` of a label
 * the resolver answers (`ogNameFromHost`: one label, ASCII, ENSIP-15 normal, at most 32 bytes).
 */
export function labelOfKey (key: string): string | null {
  const label = textOfKey(key)
  if (label === null) return null
  try {
    if (ogNameFromHost(`${label}.og`).path !== label || label.includes('.')) return null
  } catch {
    return null
  }
  return keyOf(label) === key.toLowerCase() ? label : null
}

/** The 2022 wrapper's transfers of a token up to `block`. */
export async function transfersOf (chain: CutChain, tokenId: bigint, block: number): Promise<Log[]> {
  const logs = await chain.getLogs({ address: WRAPPER, topics: [TOPICS.transfer, null, null, idTopic(tokenId)], fromBlock: DEPLOY_BLOCKS.wrapper, toBlock: block })
  return logs.filter((log) => (log.topics[0] ?? '').toLowerCase() === TOPICS.transfer)
}
