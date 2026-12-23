// Several datagrams as one message between the broker and a page's preload: a message between processes costs far more
// than the bytes in it. Only what one turn of a loop has at hand goes together, so no datagram waits for another.
//
// A batch is one buffer of records in the order the datagrams go, each a head of HEAD bytes (big-endian) and its bytes:
//   2 length, 2 port, 1 TTL (0: none named), 1 the address, by its place in `peers`.
// The page's end of it is in src/preload/surface/main-world-udp.ts, which can import nothing.

export interface DatagramBatch {
  readonly data: Uint8Array
  readonly peers: readonly string[]
}

export interface BatchedDatagram {
  readonly data: Uint8Array
  readonly address: string
  readonly port: number
  readonly ttl?: number
}

/** Broker to page, in the place of as many `datagram` messages. `dropped` is that message's running total. */
export interface DatagramsMessage extends DatagramBatch {
  readonly kind: 'datagrams'
  readonly handleId: string
  readonly dropped: number
}

/** Page to broker, in the place of as many `send` messages; each datagram is judged, answered and counted on its own. */
export interface SendManyMessage extends DatagramBatch {
  readonly kind: 'send-many'
  readonly handleId: string
}

export const HEAD = 6
/** The most datagrams of one batch. */
export const BATCH_COUNT = 64
/** A batch ends before it would pass this many bytes, unless one datagram does alone: Chromium copies a message of up to 64 KiB in place and makes shared memory for a larger one. */
export const BATCH_BYTES = 60 * 1024

/** At most BATCH_COUNT datagrams, each with a port and a length of two bytes and a TTL of one. */
export function packDatagrams (datagrams: readonly BatchedDatagram[]): DatagramBatch {
  let size = 0
  for (const { data } of datagrams) size += HEAD + data.byteLength
  const out = new Uint8Array(size)
  const view = new DataView(out.buffer)
  const peers: string[] = []
  let at = 0
  for (const { data, address, port, ttl } of datagrams) {
    let peer = peers.indexOf(address)
    if (peer === -1) peer = peers.push(address) - 1
    view.setUint16(at, data.byteLength)
    view.setUint16(at + 2, port)
    out[at + 4] = ttl ?? 0
    out[at + 5] = peer
    out.set(data, at + HEAD)
    at += HEAD + data.byteLength
  }
  return { data: out, peers }
}

/**
 * The datagrams of a batch, or `undefined` for one this format does not describe whole: it may come from a page that
 * wrote it by hand. Their bytes are views of the batch's own.
 */
export function unpackDatagrams (batch: { readonly data?: unknown, readonly peers?: unknown }): BatchedDatagram[] | undefined {
  const { data, peers } = batch
  if (!(data instanceof Uint8Array) || !Array.isArray(peers) || peers.length > BATCH_COUNT) return undefined
  if (!peers.every((peer) => typeof peer === 'string' && peer.length > 0)) return undefined
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const datagrams: BatchedDatagram[] = []
  let at = 0
  while (at < data.byteLength) {
    if (at + HEAD > data.byteLength || datagrams.length === BATCH_COUNT) return undefined
    const start = at + HEAD
    const end = start + view.getUint16(at)
    const port = view.getUint16(at + 2)
    const ttl = data[at + 4] ?? 0
    const address = (peers as readonly string[])[data[at + 5] ?? 0]
    if (end > data.byteLength || port === 0 || address === undefined) return undefined
    datagrams.push(ttl === 0 ? { data: data.subarray(start, end), address, port } : { data: data.subarray(start, end), address, port, ttl })
    at = end
  }
  return datagrams.length === 0 ? undefined : datagrams
}
