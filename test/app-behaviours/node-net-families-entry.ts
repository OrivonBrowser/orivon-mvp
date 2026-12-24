// Bundled against the shim by ./e2e-app-node-net-families.test.ts into the fixture app's page script: a Node program
// that listens without naming a host, and one that talks IPv6 datagrams.
import * as dgram from 'dgram'
import * as net from 'net'
import type { AddressInfo } from 'net'

const heard: unknown[] = []
const servers: net.Server[] = []

/** Listens on `port` with no host, answering each connection with what the server read its peer as. */
async function listen (): Promise<AddressInfo> {
  const server = net.createServer((socket) => { socket.end(JSON.stringify({ address: socket.remoteAddress, family: socket.remoteFamily })) })
  servers.push(server)
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, resolve) })
  return server.address() as AddressInfo
}

let udp: dgram.Socket | undefined

async function bind (): Promise<AddressInfo> {
  const socket = udp = dgram.createSocket('udp6')
  socket.on('message', (message, from) => {
    heard.push({ text: message.toString(), address: from.address, family: from.family, port: from.port })
    if (message.toString() === 'from the peer') socket.send('answered', from.port, from.address)
  })
  await new Promise<void>((resolve, reject) => { socket.once('error', reject); socket.bind(0, resolve) })
  return socket.address()
}

async function send (text: string, port: number, address: string): Promise<string> {
  return await new Promise((resolve) => { udp!.send(text, port, address, (error) => { resolve(error === null || error === undefined ? 'sent' : String(error)) }) })
}

;(window as unknown as { probe: unknown }).probe = { listen, bind, send, heard: () => heard }
