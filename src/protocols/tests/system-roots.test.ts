// A test root that only "the system" knows, and a server signed by it, asked over Node's own `https` and `fetch`.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, get } from 'node:https'
import type { Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSystemRoots } from '../system-roots.js'

const folder = mkdtempSync(join(tmpdir(), 'system-roots-'))
const file = (name: string): string => join(folder, name)
const openssl = (args: string[]): void => { execFileSync('openssl', args, { stdio: 'pipe' }) }
const before = getCACertificates('default')
let server: Server
let url = ''
let root = ''

beforeAll(async () => {
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Orivon test root', '-addext', 'basicConstraints=critical,CA:TRUE', '-keyout', file('root.key'), '-out', file('root.pem')])
  writeFileSync(file('leaf.ext'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\n')
  openssl(['req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-keyout', file('leaf.key'), '-out', file('leaf.csr')])
  openssl(['x509', '-req', '-in', file('leaf.csr'), '-CA', file('root.pem'), '-CAkey', file('root.key'), '-CAcreateserial', '-days', '2', '-extfile', file('leaf.ext'), '-out', file('leaf.pem')])
  root = readFileSync(file('root.pem'), 'utf8')
  server = createServer({ cert: readFileSync(file('leaf.pem')), key: readFileSync(file('leaf.key')) }, (_request, response) => { response.end('ok') })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  url = `https://localhost:${String((server.address() as AddressInfo).port)}/`
})

afterAll(() => {
  setDefaultCACertificates(before)
  server.close()
  rmSync(folder, { recursive: true, force: true })
})

/** `ok`, or the code the certificate was refused with. */
async function viaHttps (options: object = {}): Promise<string> {
  return await new Promise((resolve) => {
    get(url, { agent: false, ...options }, (response) => { response.resume(); resolve('ok') }).on('error', (error: NodeJS.ErrnoException) => { resolve(error.code ?? error.message) })
  })
}

async function viaFetch (): Promise<string> {
  return await fetch(url, { headers: { connection: 'close' } }).then(async (response) => await response.text(), (error: Error) => (error.cause as NodeJS.ErrnoException).code ?? '')
}

describe('the system\'s trusted roots', () => {
  it('leave Node\'s default alone for a connection that asks for them itself', async () => {
    const roots = createSystemRoots(async () => [root])
    expect(await viaHttps()).toBe('UNABLE_TO_VERIFY_LEAF_SIGNATURE')
    expect(await viaHttps({ secureContext: await roots.context() })).toBe('ok')
    expect(await viaHttps()).toBe('UNABLE_TO_VERIFY_LEAF_SIGNATURE')
  })

  it('share one context until the list the runtime trusts is set again', async () => {
    const roots = createSystemRoots(async () => [root])
    const first = await roots.context()
    expect(await roots.context()).toBe(first)
    setDefaultCACertificates(before.slice(1))
    const second = await roots.context()
    expect(second).not.toBe(first)
    expect(await roots.context()).toBe(second)
    setDefaultCACertificates(before)
  })

  it('give no context when the system adds nothing', async () => {
    expect(await createSystemRoots(async () => []).context()).toBeUndefined()
  })

  it('go on without them when the store cannot be read, or is too slow', async () => {
    expect(await createSystemRoots(async () => { throw new Error('no store') }).trust()).toEqual([])
    expect(await createSystemRoots(async () => await new Promise<string[]>(() => {}), 10).trust()).toEqual([])
  })

  it('count without waiting for the store: null until it is read', async () => {
    let done: (roots: string[]) => void = () => {}
    const roots = createSystemRoots(async () => await new Promise<string[]>((resolve) => { done = resolve }))
    expect(roots.count()).toBeNull()
    done([root])
    await roots.extra()
    expect(roots.count()).toBe(1)
  })

  it('read the store once, on a thread, and keep only what Node lacks', async () => {
    const known = new Set(before.map((pem) => pem.replace(/\s/g, '')))
    const extra = await createSystemRoots(undefined, 30_000).extra()
    expect(extra.filter((pem) => known.has(pem.replace(/\s/g, '')))).toEqual([])
  })

  it('make `https` and `fetch` accept what they refused before', async () => {
    expect(await viaFetch()).toBe('UNABLE_TO_VERIFY_LEAF_SIGNATURE')
    expect(await createSystemRoots(async () => [root]).trust()).toEqual([root])
    expect(await viaHttps()).toBe('ok')
    expect(await viaFetch()).toBe('ok')
  })
})
