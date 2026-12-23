// A server 600 ms and more away whose name has a second address this computer
// cannot reach: the connection must wait for the first. The delay is made by a
// listener whose queue is full while it does not accept, so the kernel drops the
// opening packet and the client sends it again a second later. Linux does so;
// the other systems are not asked here.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { connect, getDefaultAutoSelectFamilyAttemptTimeout, setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { afterAll, describe, expect, it } from 'vitest'
import { waitForSlowConnects } from '../../slow-connects.js'
import { createDirectFetch } from '../direct-fetch.js'

const HOST = 'slow.example'

/** Listens on 127.0.0.1 and passes each connection on; accepts nothing for `stall` ms once told the queue is full. */
const LISTENER = `
const { createServer, connect } = require('node:net')
const { parentPort, workerData } = require('node:worker_threads')
const held = new Int32Array(workerData.held)
const server = createServer((socket) => {
  const onward = connect(workerData.port, '127.0.0.1')
  socket.on('error', () => onward.destroy())
  onward.on('error', () => socket.destroy())
  socket.pipe(onward).pipe(socket)
})
server.listen({ port: 0, host: '127.0.0.1', backlog: 1 }, () => {
  parentPort.postMessage(server.address().port)
  Atomics.wait(held, 0, 0)
  Atomics.wait(held, 0, 1, workerData.stall)
})
`

describe.skipIf(process.platform !== 'linux')('a direct fetch over a slow line', () => {
  const before = getDefaultAutoSelectFamilyAttemptTimeout()
  const cleanups: Array<() => unknown> = []
  afterAll(async () => {
    setDefaultAutoSelectFamilyAttemptTimeout(before)
    for (const cleanup of cleanups.reverse()) await cleanup()
  })

  it('waits for an address that answers after 600 ms while the next one cannot be reached', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'slow-connect-'))
    cleanups.push(() => { rmSync(dir, { recursive: true, force: true }) })
    const [certFile, keyFile] = [join(dir, 'cert.pem'), join(dir, 'key.pem')]
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST}`, '-keyout', keyFile, '-out', certFile], { stdio: 'pipe' })
    const cert = readFileSync(certFile, 'utf8')
    const server = createServer({ cert, key: readFileSync(keyFile, 'utf8') }, (_request, response) => { response.end('there') })
    cleanups.push(() => { server.closeAllConnections(); server.close() })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')

    const held = new SharedArrayBuffer(4)
    const worker = new Worker(LISTENER, { eval: true, workerData: { held, port: (server.address() as AddressInfo).port, stall: 700 } })
    cleanups.push(async () => await worker.terminate())
    const [port] = await once(worker, 'message') as [number]
    const fillers: Socket[] = []
    cleanups.push(() => { for (const socket of fillers) socket.destroy() })
    for (let i = 0; i < 2; i += 1) {
      const filler = connect(port, '127.0.0.1')
      filler.on('error', () => {})
      fillers.push(filler)
      await once(filler, 'connect')
    }

    waitForSlowConnects()
    Atomics.store(new Int32Array(held), 0, 1)
    Atomics.notify(new Int32Array(held), 0)
    const began = Date.now()
    // 127.0.0.2 has nothing listening: it refuses at once, as an IPv6 address does where there is no IPv6.
    const response = await createDirectFetch({ fixture: { ca: cert } })(`https://${HOST}:${String(port)}/x`, undefined, ['127.0.0.1', '127.0.0.2'])
    expect(await response.text()).toBe('there')
    expect(Date.now() - began).toBeGreaterThan(600)
  }, 20_000)
})
