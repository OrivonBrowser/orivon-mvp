// Ledger's USB framing and the WebHID transport that carries it, written for this fixture alone: nothing here is imported from
// the browser or from a Ledger library. A message (an APDU going out, a response coming back) is cut into 64-byte packets:
// channel (2 bytes), tag 0x05, sequence number (2 bytes), and in every packet the next bytes of the message preceded, once, by its
// length (2 bytes); the last packet is padded with zeros. A response ends with a two-byte status word.

export const LEDGER_VENDOR_ID = 0x2c97
export const LEDGER_USAGE_PAGE = 0xffa0
export const PACKET_SIZE = 64
export const CHANNEL = 0x0101
export const TAG = 0x05
const HEADER = 5
const MAX_MESSAGE = 0xffff

/** A failure of the device or of the line to it. `word` is the short name the panel and the Account read: 'no-device', 'locked', 'no-app', 'rejected', 'blind', 'frame', 'aborted', 'device'. */
export class LedgerError extends Error {
  constructor (word, detail = '') {
    super(detail === '' ? word : `${word}: ${detail}`)
    this.name = 'LedgerError'
    this.word = word
  }
}

/** The packets that carry `message`, in order. */
export function splitMessage (message, channel = CHANNEL) {
  if (!(message instanceof Uint8Array) || message.length > MAX_MESSAGE) throw new LedgerError('frame', 'a message that cannot be framed')
  const stream = new Uint8Array(2 + message.length)
  stream[0] = message.length >> 8
  stream[1] = message.length & 0xff
  stream.set(message, 2)
  const room = PACKET_SIZE - HEADER
  const packets = []
  for (let sequence = 0; sequence * room < stream.length; sequence++) {
    const packet = new Uint8Array(PACKET_SIZE)
    packet.set([channel >> 8, channel & 0xff, TAG, sequence >> 8, sequence & 0xff])
    packet.set(stream.subarray(sequence * room, (sequence + 1) * room), HEADER)
    packets.push(packet)
  }
  return packets
}

/** Joins the packets of one message. `push` gives the message when a packet completes it and null before; a packet out of order, for another channel or past the end throws. */
export function createJoiner (channel = CHANNEL) {
  let expected = 0
  let total = -1
  let have = 0
  let done = false
  const parts = []
  return {
    push (packet) {
      if (done || !(packet instanceof Uint8Array) || packet.length !== PACKET_SIZE) throw new LedgerError('frame', 'a packet that does not belong')
      if (((packet[0] << 8) | packet[1]) !== channel || packet[2] !== TAG) throw new LedgerError('frame', 'a packet of another channel or kind')
      if (((packet[3] << 8) | packet[4]) !== expected) throw new LedgerError('frame', 'a packet out of order')
      expected += 1
      let body = packet.subarray(HEADER)
      if (total < 0) {
        total = (body[0] << 8) | body[1]
        body = body.subarray(2)
      }
      const take = Math.min(body.length, total - have)
      parts.push(body.slice(0, take))
      have += take
      if (have < total) return null
      done = true
      const message = new Uint8Array(total)
      let at = 0
      for (const part of parts) {
        message.set(part, at)
        at += part.length
      }
      return message
    }
  }
}

/** A response cut into its data and its status word. */
export function splitResponse (response) {
  if (!(response instanceof Uint8Array) || response.length < 2) throw new LedgerError('frame', 'a response with no status word')
  return { data: response.slice(0, response.length - 2), status: (response[response.length - 2] << 8) | response[response.length - 1] }
}

/** The device that carries Ledger's own interface among `devices`, or undefined. */
export function findLedger (devices) {
  const ledgers = devices.filter((device) => device.vendorId === LEDGER_VENDOR_ID)
  return ledgers.find((device) => (device.collections ?? []).some((collection) => collection.usagePage === LEDGER_USAGE_PAGE)) ?? ledgers[0]
}

/** Asks the person for a device; needs a user gesture and a page the browser lets ask. */
export async function requestLedger (hid) {
  return findLedger(await hid.requestDevice({ filters: [{ vendorId: LEDGER_VENDOR_ID }] }))
}

/**
 * A line to `device`: `exchange(message, { signal })` sends one message and waits for the whole response, one at a time. There is no
 * time limit, because the person may take minutes to approve on the device; an abort closes the device, since its late answer
 * cannot be told from the next one's, and the transport is `closed` from then on.
 */
export async function openTransport (device, hid) {
  if (!device.opened) await device.open()
  let closed = false
  let chain = Promise.resolve()
  // A device that goes away between two commands is noticed here, so the next caller opens a new line instead of writing to a dead one.
  const onLost = (event) => { if (event.device === device) closed = true }
  hid.addEventListener('disconnect', onLost)

  const close = async () => {
    closed = true
    hid.removeEventListener('disconnect', onLost)
    try {
      await device.close()
    } catch { /* already gone */ }
  }

  const once = (message, signal) => new Promise((resolve, reject) => {
    if (closed) return reject(new LedgerError('no-device'))
    const joiner = createJoiner()
    const settle = (finish, value) => {
      device.removeEventListener('inputreport', onReport)
      hid.removeEventListener('disconnect', onGone)
      signal?.removeEventListener('abort', onAbort)
      finish(value)
    }
    const onReport = (event) => {
      try {
        const message = joiner.push(new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength))
        if (message !== null) settle(resolve, message)
      } catch (error) {
        settle(reject, error)
      }
    }
    const onGone = (event) => {
      if (event.device !== device) return
      closed = true
      settle(reject, new LedgerError('no-device'))
    }
    const onAbort = () => {
      settle(reject, new LedgerError('aborted'))
      void close()
    }
    device.addEventListener('inputreport', onReport)
    hid.addEventListener('disconnect', onGone)
    if (signal?.aborted === true) return onAbort()
    signal?.addEventListener('abort', onAbort)
    void (async () => {
      for (const packet of splitMessage(message)) await device.sendReport(0, packet)
    })().catch(() => {
      closed = true
      settle(reject, new LedgerError('no-device'))
    })
  })

  return {
    get closed () { return closed },
    exchange (message, { signal } = {}) {
      const run = chain.then(() => once(message, signal))
      chain = run.catch(() => {})
      return run
    },
    close
  }
}
