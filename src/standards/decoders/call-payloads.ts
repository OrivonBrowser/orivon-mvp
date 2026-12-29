// The payload a built-in decoder reads, made from the arguments of the call it explains, for the functions whose arguments state the
// whole of what happens. A function whose effect depends on what only the browser knows (which batch pays for an upload, which key signs
// a feed) has no payload here, and its confirmation shows its arguments instead.

const enc = new TextEncoder()
const IPFS_ADD = 1
const IPFS_PIN = 2
const IPFS_UNPIN = 3
const SWARM_FEED_MAKE = 3

function ipfsStore (fn: string, args: readonly unknown[]): Uint8Array | null {
  if (fn === 'add') {
    const bytes = args[0]
    const name = args[1]
    if (!(bytes instanceof Uint8Array) || (name !== undefined && name !== null && typeof name !== 'string')) return null
    const label = typeof name === 'string' ? enc.encode(name) : new Uint8Array(0)
    const out = new Uint8Array(5 + label.byteLength)
    out[0] = IPFS_ADD
    new DataView(out.buffer).setUint32(1, bytes.byteLength, false)
    out.set(label, 5)
    return out
  }
  const action = fn === 'pin' ? IPFS_PIN : fn === 'unpin' ? IPFS_UNPIN : 0
  const cid = args[0]
  if (action === 0 || typeof cid !== 'string') return null
  const body = enc.encode(cid)
  return Uint8Array.from([action, ...body])
}

function swarmPublish (fn: string, args: readonly unknown[]): Uint8Array | null {
  const label = args[0]
  if (fn !== 'feedCreate' || typeof label !== 'string') return null
  return Uint8Array.from([SWARM_FEED_MAKE, ...enc.encode(label)])
}

/** The payload the built-in decoder `decoderId` reads for `fn(...args)`, or null when none states the call. */
export function payloadOfCall (decoderId: string, fn: string, args: readonly unknown[]): Uint8Array | null {
  switch (decoderId) {
    case 'ipfs-store': return ipfsStore(fn, args)
    case 'swarm-publish': return swarmPublish(fn, args)
    default: return null
  }
}
