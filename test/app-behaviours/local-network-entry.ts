// Bundled against the shim by ./e2e-app-local-network.test.ts into a fixture page's script: what a peer-to-peer app does
// when another device of the same home answers. A `dgram` socket on every interface sends to an address it learned at run
// time and reads the reply; the raw contract says which sends were refused, which `dgram` has no event for. Each socket
// stays open for the page's life, so a permission taken back meets a socket already in use.

import dgram from 'dgram'

export interface Reply { readonly text: string, readonly address: string, readonly port: number }
export interface Refusal { readonly address: string, readonly port: number, readonly code: string }

const REPLY_MS = 3_000

let bound: Promise<dgram.Socket> | undefined

async function socketOf (): Promise<dgram.Socket> {
  bound ??= new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4')
    socket.once('error', reject)
    socket.bind(0, () => { resolve(socket) })
  })
  return await bound
}

/** Sends `text` and resolves with the reply that carries it, or null when none came. */
async function ask (address: string, port: number, text: string): Promise<Reply | null> {
  const socket = await socketOf()
  return await new Promise((resolve, reject) => {
    const settle = (reply: Reply | null): void => { clearTimeout(timer); socket.off('message', onMessage); resolve(reply) }
    const onMessage = (message: Buffer, from: { address: string, port: number }): void => {
      if (message.toString() === text) settle({ text, address: from.address, port: from.port })
    }
    const timer = setTimeout(() => { settle(null) }, REPLY_MS)
    socket.on('message', onMessage)
    socket.send(text, port, address, (error) => { if (error !== null) reject(error) })
  })
}

interface RawSocket { writable: WritableStream<unknown>, refusals: ReadableStream<Refusal> }
let raw: Promise<{ write: (datagram: unknown) => Promise<void>, refusals: ReadableStreamDefaultReader<Refusal> }> | undefined

let waiting: Promise<ReadableStreamReadResult<Refusal>> | undefined

/** What the broker says of one send to each target, in order: the refusal, or `not refused` when none came. */
async function refusals (targets: ReadonlyArray<readonly [string, number]>): Promise<Refusal[]> {
  raw ??= (globalThis as unknown as { orivon: { net: { udpBind: (o: { port: number, scope: string }) => Promise<RawSocket> } } }).orivon.net
    .udpBind({ port: 0, scope: 'network' })
    .then((socket) => { const writer = socket.writable.getWriter(); return { write: async (datagram) => { await writer.write(datagram) }, refusals: socket.refusals.getReader() } })
  const socket = await raw
  const seen: Refusal[] = []
  // A read that outlived its send is kept for the next one, so no refusal is read twice or lost.
  for (const [address, port] of targets) {
    await socket.write({ data: new TextEncoder().encode('nobody should read this'), address, port, family: address.includes(':') ? 'IPv6' : 'IPv4' })
    waiting ??= socket.refusals.read()
    const answer = await Promise.race([waiting, new Promise<undefined>((resolve) => { setTimeout(() => { resolve(undefined) }, REPLY_MS) })])
    if (answer !== undefined) waiting = undefined
    seen.push(answer?.value ?? { address, port, code: 'not refused' })
  }
  return seen
}

;(globalThis as unknown as { localNetworkE2e: unknown }).localNetworkE2e = { ask, refusals }
