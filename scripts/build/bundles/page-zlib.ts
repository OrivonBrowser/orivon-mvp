// `node:zlib` for a page script: a page has no Node, and the one thing a bundled module asks of it is to inflate a small zlib stream (a photo's embedded profile, read by the check
// before publishing), bounded as Node's `maxOutputLength` bounds it. Built on the inflate the repository already ships; the page script build aliases `node:zlib` to this file.
import { Inflate } from 'pako'

export function inflateSync (data: Uint8Array, options: { readonly maxOutputLength?: number } = {}): Uint8Array {
  const limit = options.maxOutputLength ?? Number.POSITIVE_INFINITY
  const parts: Uint8Array[] = []
  let total = 0
  const inflator = new Inflate()
  inflator.onData = (chunk: Uint8Array): void => {
    total += chunk.length
    if (total > limit) throw new RangeError('the inflated data is longer than its limit')
    parts.push(chunk)
  }
  inflator.push(data, true)
  if (inflator.err !== 0) throw new Error(inflator.msg)
  const out = new Uint8Array(total)
  let at = 0
  for (const part of parts) { out.set(part, at); at += part.length }
  return out
}
