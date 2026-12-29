// Whether a service's own gateway serves the first block of a folder, and whether that block is the one its content id names. A service that says it
// holds a folder and cannot serve its root, or serves other bytes, has not shown that it holds it. Pure over the `fetch` it is given.

import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import type { Fetch } from './pin-wire.js'

/** What the gateway showed: the root block hashes to the content id, it is not there to be read, or it answered bytes that are not the block. */
export type GatewayVerdict = 'held' | 'absent' | 'wrong'

/** The longest a gateway is waited for, and the most bytes of the root block that are read. */
export const GATEWAY_MS = 8000
export const MAX_ROOT_BLOCK = 2 * 1024 * 1024

async function bytesOf (response: Response): Promise<Uint8Array | undefined> {
  const reader = response.body?.getReader()
  if (reader === undefined) return undefined
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const step = await reader.read()
      if (step.done) break
      size += step.value.byteLength
      if (size > MAX_ROOT_BLOCK) return undefined
      chunks.push(step.value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  const whole = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) { whole.set(chunk, at); at += chunk.byteLength }
  return whole
}

export async function verifyRoot (fetch: Fetch, gateway: string, cid: string, signal?: AbortSignal, timeoutMs = GATEWAY_MS): Promise<GatewayVerdict> {
  const stop = signal === undefined ? AbortSignal.timeout(timeoutMs) : AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
  try {
    const response = await fetch(`${gateway}/ipfs/${cid}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw' }, redirect: 'error', signal: stop })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return 'absent'
    }
    const block = await bytesOf(response)
    const root = CID.parse(cid)
    if (block === undefined) return 'wrong'
    // Only a SHA-256 content id can be checked here; any other is as good as not served.
    if (root.multihash.code !== sha256.code) return 'absent'
    const digest = await sha256.digest(block)
    const same = digest.digest.length === root.multihash.digest.length && digest.digest.every((byte, index) => byte === root.multihash.digest[index])
    return same ? 'held' : 'wrong'
  } catch {
    return 'absent'
  }
}
