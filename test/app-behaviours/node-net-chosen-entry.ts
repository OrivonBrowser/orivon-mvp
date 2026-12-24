// Bundled against the shim by ./e2e-app-node-net-chosen.test.ts into the fixture app's page script: a Node program
// that names the address it listens or binds on and the port it connects from, cuts its connections, and joins a
// multicast group.

import * as dgram from 'dgram'
import * as net from 'net'
import type { AddressInfo } from 'net'
import { Worker } from 'worker_threads'
import { reset, type Kind } from './node-net-chosen-run.js'

const open: Array<{ close: () => unknown }> = []
const code = (error: unknown): string => String((error as NodeJS.ErrnoException).code)

/** Listens on `host`, answering each connection with `hello`: the address the server reads of itself, or the code. */
async function listen (host: string): Promise<AddressInfo | string> {
  const server = net.createServer((socket) => { socket.end('hello') })
  return await new Promise((resolve) => {
    server.once('error', (error) => { resolve(code(error)) })
    server.listen(0, host, () => { open.push(server); resolve(server.address() as AddressInfo) })
  })
}

const datagrams: string[] = []

/** Binds on `host`, keeping each datagram that arrives. */
async function bind (host: string): Promise<AddressInfo | string> {
  const socket = dgram.createSocket('udp4')
  socket.on('message', (message) => { datagrams.push(message.toString()) })
  return await new Promise((resolve) => {
    socket.once('error', (error) => { resolve(code(error)) })
    socket.bind(0, host, () => { open.push(socket); resolve(socket.address()) })
  })
}

/** Connects from `localPort`: what the program reads of its own end, or the error's code and call. The connection stays open. */
async function connectFrom (port: number, localPort: number): Promise<unknown> {
  const socket = net.connect({ port, host: '127.0.0.1', localPort })
  return await new Promise((resolve) => {
    socket.once('connect', () => { open.push({ close: () => socket.destroy() }); resolve({ localPort: socket.localPort }) })
    socket.once('error', (error: NodeJS.ErrnoException) => { resolve({ code: error.code, syscall: error.syscall }) })
  })
}

async function resetFromThread (kind: Kind, port: number): Promise<string> {
  const thread = new Worker('/thread.js')
  try {
    return await new Promise((resolve, reject) => {
      thread.once('message', resolve)
      thread.once('error', reject)
      thread.postMessage({ kind, port })
    })
  } finally {
    await thread.terminate()
  }
}

interface Member { readonly socket: dgram.Socket, readonly port: number, readonly heard: string[] }

async function member (): Promise<Member> {
  const socket = dgram.createSocket('udp4')
  const heard: string[] = []
  socket.on('message', (message) => { heard.push(message.toString()) })
  socket.on('error', (error) => { heard.push(`error ${code(error)}`) })
  await new Promise<void>((resolve) => { socket.bind(0, resolve) })
  return { socket, port: socket.address().port, heard }
}

/** What `addMembership` of a bound socket throws, or `joined`. */
async function join (group: string, card: string | undefined): Promise<string> {
  const { socket } = await member()
  try {
    socket.addMembership(group, card)
    return 'joined'
  } catch (error) {
    return code(error)
  } finally {
    socket.close()
  }
}

/** Two members of `group` on `card`, each sending the other a datagram that stays on the link: what each heard. */
async function hear (group: string, card: string): Promise<string[][]> {
  const both = [await member(), await member()] as const
  try {
    for (const { socket } of both) {
      socket.addMembership(group, card)
      socket.setMulticastInterface(card)
      socket.setMulticastTTL(1)
      socket.setMulticastLoopback(true)
    }
    both[0].socket.send('from the first', both[1].port, group)
    both[1].socket.send('from the second', both[0].port, group)
    const until = Date.now() + 10_000
    while (both.some(({ heard }) => heard.length === 0) && Date.now() < until) await new Promise((resolve) => { setTimeout(resolve, 50) })
    return both.map(({ heard }) => heard)
  } finally {
    for (const { socket } of both) socket.close()
  }
}

const heardSoFar = (): string[] => datagrams.splice(0)

const closeAll = (): void => { for (const one of open.splice(0)) one.close() }

;(window as unknown as { probe: unknown }).probe = { listen, bind, connectFrom, reset, resetFromThread, join, hear, heardSoFar, closeAll }
