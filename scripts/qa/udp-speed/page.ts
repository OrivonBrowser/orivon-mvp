// The page of udp-speed-probe.mjs: the Bare worker's page, and what sends and hears plain datagrams through `orivon.net`.
import '../../../test/app-behaviours/bare-worker-entry.ts'
import type { Orivon } from '../../../src/contracts/index.js'

const net = (globalThis as unknown as { orivon: Orivon }).orivon.net

/** Sends `count` datagrams of `size` bytes, each with its number in its first four bytes, as fast as they are taken. */
async function send (own: number, to: number, count: number, size: number): Promise<object> {
  const socket = await net.udpBind({ port: own })
  const writer = socket.writable.getWriter()
  const from = performance.now()
  for (let i = 0; i < count; i++) {
    const data = new Uint8Array(size)
    new DataView(data.buffer).setUint32(0, i)
    await writer.ready
    writer.write({ data, address: '127.0.0.1', port: to, family: 'IPv4' }).catch(() => {})
  }
  await writer.ready
  const ms = performance.now() - from
  await new Promise((resolve) => { setTimeout(resolve, 300) })
  const refused = socket.droppedOutbound
  await socket.close()
  return { ms, refused }
}

let heard: (() => Promise<object>) | undefined

/** Hears datagrams and tells the sender, every 32 and at each pause, how many came; `heard` ends it. */
async function hear (own: number, to: number): Promise<void> {
  const socket = await net.udpBind({ port: own })
  const reader = socket.readable.getReader()
  const writer = socket.writable.getWriter()
  let count = 0
  let told = 0
  let bytes = 0
  let late = 0
  let next = 0
  let first = 0
  let last = 0
  const tell = (): void => {
    told = count
    const data = new Uint8Array(4)
    new DataView(data.buffer).setUint32(0, count)
    writer.write({ data, address: '127.0.0.1', port: to, family: 'IPv4' }).catch(() => {})
  }
  const pause = setInterval(() => { if (told !== count) tell() }, 5)
  const over = (async () => {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      last = performance.now()
      if (count === 0) first = last
      const number = new DataView(value.data.buffer, value.data.byteOffset).getUint32(0)
      if (number < next) late++
      next = number + 1
      count++
      bytes += value.data.byteLength
      if (count - told >= 32) tell()
    }
  })()
  heard = async () => {
    clearInterval(pause)
    const dropped = socket.droppedInbound
    await socket.close()
    await over.catch(() => {})
    return { count, bytes, late, dropped, ms: last - first }
  }
}

Object.assign((globalThis as unknown as { bareE2e: object }).bareE2e, { rawSend: send, rawHear: hear, rawHeard: async () => await heard?.() })
