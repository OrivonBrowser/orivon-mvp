// A browser that answers nothing for longer than the 15 seconds after which a silent connection is asked about, as on a computer
// whose memory or disk is overrun: a write to a TCP connection, a datagram and a file's stream, all begun while it stood still, are
// carried out when it goes on, and the connections stand. The browser's main thread is held, the page's is not.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-connections-outlast-a-busy-browser.test.ts
import { createSocket } from 'node:dgram'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import type { Orivon } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { appManifest, grantApp, pageCall, startAppServer } from './app-behaviour-support.js'

const BIND = '47710-47790'
/** The page starts its writes this long after it was asked, with the browser standing still by then, */
const START_MS = 3_000
/** which it does for this long. */
const HELD_MS = 24_000

interface Came { readonly write: string, readonly datagram: string, readonly stream: string, readonly again: string, readonly connections: string }

it('[app:connections-outlast-a-busy-browser] a TCP connection, a UDP socket and a file stream written to while the browser stands still for 20 seconds go on once it does', async () => {
  let heard = ''
  const peer = createServer((socket) => { socket.on('error', () => {}); socket.on('data', (data) => { heard += String(data); socket.write('heard') }) })
  await new Promise<void>((resolve) => { peer.listen(0, '127.0.0.1', resolve) })
  const tcp = (peer.address() as AddressInfo).port
  const datagrams: string[] = []
  const far = createSocket('udp4')
  far.on('message', (data) => { datagrams.push(String(data)) })
  await new Promise<void>((resolve) => { far.bind(0, '127.0.0.1', resolve) })
  const udp = far.address().port

  const server = await startAppServer()
  const { app, chrome } = await launchShell({})
  try {
    const connect = [`127.0.0.1:${String(tcp)}`]
    const send = [`127.0.0.1:${String(udp)}`]
    await grantApp(app, server.origin, appManifest('busy-browser', { fs: { quotaBytes: 1024 * 1024 }, net: { tcp: { connect }, udp: { send, bind: { local: [BIND] } } } }), [
      { capability: 'fs', patterns: [] }, { capability: 'tcp.connect', patterns: connect }, { capability: 'udp.send', patterns: send }, { capability: 'udp.bind.local', patterns: [BIND] }
    ])
    const view = await visit(app, chrome, `${server.origin}/`)
    await pageCall(server, view, async (toTcp: number, toUdp: number, startMs: number) => {
      const { net, fs } = (globalThis as unknown as { orivon: Orivon }).orivon
      const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
      const socket = await net.connect({ host: '127.0.0.1', port: toTcp })
      const [writer, reader] = [socket.writable.getWriter(), socket.readable.getReader()]
      const bound = await net.udpBind({ port: 0, scope: 'local' })
      const outgoing = bound.writable.getWriter()
      const file = await fs.open('stream', 'w')
      const stream = file.writable().getWriter()
      const said = async (work: Promise<unknown>): Promise<string> => await work.then(() => 'done', (error: { code?: string }) => `failed: ${String(error.code)}`)
      setTimeout(() => {
        void (async () => {
          const [write, datagram, streamed] = await Promise.all([
            said(writer.write(bytes('while it stood still, ')).then(async () => await reader.read())),
            said(outgoing.write({ address: '127.0.0.1', port: toUdp, family: 'IPv4', data: bytes('one') })),
            said(stream.write(bytes('streamed')).then(async () => { await stream.close() }))
          ])
          const again = await said(Promise.all([writer.write(bytes('and after')).then(async () => await reader.read()), outgoing.write({ address: '127.0.0.1', port: toUdp, family: 'IPv4', data: bytes('two') })]))
          const open = new Promise<string>((resolve) => { setTimeout(() => { resolve('open') }, 1_000) })
          const connections = await Promise.race([said(socket.closed), said(bound.closed), open])
          ;(globalThis as unknown as { came: unknown }).came = { write, datagram, stream: streamed, again, connections }
        })()
      }, startMs)
    }, tcp, udp, START_MS)

    await app.evaluate((_electron, ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }, HELD_MS)
    let came: Came | undefined
    await expect.poll(async () => { came = await pageCall(server, view, async () => (globalThis as unknown as { came?: Came }).came); return came !== undefined }, { timeout: 30_000 }).toBe(true)
    expect(came).toEqual({ write: 'done', datagram: 'done', stream: 'done', again: 'done', connections: 'open' })
    expect(heard).toBe('while it stood still, and after')
    await expect.poll(() => datagrams).toEqual(['one', 'two'])
    expect(await pageCall(server, view, async () => new TextDecoder().decode(await (globalThis as unknown as { orivon: Orivon }).orivon.fs.readFile('stream')))).toBe('streamed')
  } finally {
    await closeElectron(app)
    await server.close()
    peer.close()
    far.close()
  }
  expect(await assertNoElectronSurvivors()).toEqual([])
}, QA_TEST_TIMEOUT_MS)
