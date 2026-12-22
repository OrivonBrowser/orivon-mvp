// The streams a tunnel's Worker hands to its page, made of the client's own sockets. Pure over the two shapes the client gives, so the rules
// run under plain vitest.

/** A stream through the mixnet: `read` gives null once the far end has closed, and `close` ends both directions. */
export interface MixTcp {
  read: () => Promise<Uint8Array | null>
  write: (bytes: Uint8Array) => Promise<unknown>
  close: () => Promise<unknown>
}

/** A datagram socket through the mixnet. `close` does not wake a `recv` that is waiting. */
export interface MixUdp {
  sendTo: (host: string, port: number, data: Uint8Array) => Promise<unknown>
  recv: (timeoutMs: number) => Promise<{ data: Uint8Array, host: string, port: number }>
  close: () => void
}

export interface Datagram {
  readonly data: Uint8Array
  readonly address: string
  readonly port: number
}

/** Quiet time after the writing side closed before the stream is closed: a client that closed for good and one waiting for its answer look the same. */
export const HALF_CLOSE_GRACE_MS = 10_000
/** How long one `recv` waits before the socket is looked at again, and how many may fail sooner than that before the channel is given up. */
export const RECEIVE_SLICE_MS = 5_000
export const MAX_RECEIVE_ERRORS = 5

export interface StreamsOptions {
  readonly halfCloseGraceMs?: number
}

/**
 * The two sides of one stream. The client cannot close one direction alone (closing its stream ends its reading too), so closing the writable
 * side passes nothing on: what is coming is still read, and the stream is closed once the far end ends or after `halfCloseGraceMs` with nothing
 * arriving. Cancelling the readable side, or aborting the writable one, closes it at once.
 */
export function streamsOf (tcp: MixTcp, options: StreamsOptions = {}): { readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array> } {
  const graceMs = options.halfCloseGraceMs ?? HALF_CLOSE_GRACE_MS
  let closing: Promise<unknown> | undefined
  let grace: ReturnType<typeof setTimeout> | undefined
  let writingEnded = false
  let ended: () => void = () => {}
  const over = new Promise<null>((resolve) => { ended = () => { resolve(null) } })
  const close = async (): Promise<void> => {
    clearTimeout(grace)
    ended()
    closing ??= tcp.close()
    await closing
  }
  const arm = (): void => {
    clearTimeout(grace)
    grace = setTimeout(() => { close().catch(() => {}) }, graceMs)
  }
  return {
    readable: new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        const reading = tcp.read()
        // A read the close ends may reject instead of giving null; neither is an error of the stream the person asked to end.
        reading.catch(() => {})
        const chunk = await Promise.race([reading, over])
        if (chunk === null) {
          clearTimeout(grace)
          controller.close()
          close().catch(() => {})
          return
        }
        if (writingEnded) arm()
        controller.enqueue(chunk)
      },
      cancel: close
    }),
    writable: new WritableStream<Uint8Array>({
      write: async (bytes) => { await tcp.write(bytes) },
      close: () => { writingEnded = true; arm() },
      abort: close
    })
  }
}

/** The two sides of one datagram channel; closing either closes the socket. */
export function datagramsOf (udp: MixUdp, now: () => number = () => performance.now()): { readable: ReadableStream<Datagram>, writable: WritableStream<Datagram> } {
  let open = true
  let errors = 0
  const close = (): void => {
    if (!open) return
    open = false
    udp.close()
  }
  return {
    readable: new ReadableStream<Datagram>({
      pull: async (controller) => {
        while (open) {
          const asked = now()
          try {
            const { data, host, port } = await udp.recv(RECEIVE_SLICE_MS)
            errors = 0
            controller.enqueue({ data, address: host, port })
            return
          } catch (error) {
            // A wait that ran out is a quiet socket; one that failed sooner is a failure.
            if (now() - asked < RECEIVE_SLICE_MS / 2 && ++errors >= MAX_RECEIVE_ERRORS) { close(); throw error }
          }
        }
        controller.close()
      },
      cancel: close
    }),
    writable: new WritableStream<Datagram>({ write: async ({ data, address, port }) => { await udp.sendTo(address, port, data) }, close, abort: close })
  }
}
