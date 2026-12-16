import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_ENDPOINTS } from '../../../src/main/verifier/endpoints.js'
import { GATEWAYS as PACKAGE_GATEWAYS } from '../../../src/packages/ipfs/integration/declaration.js'
import { NODE_FOLDER, dirVariable, dohEndpointsFrom, exitCodeFor, fetchLocalNode, fetchLocalNodes, gatewaysFrom, localNodeNames, notPublished } from '../fetch-local-nodes.mjs'

const GLUE = Buffer.from('a pretend glue')
const CORE = Buffer.from('a pretend core module')
const digest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const MANIFEST = (cid: string): string => JSON.stringify({
  cid,
  name: 'swarm-node',
  files: [
    { name: 'swarm-node.js', bytes: GLUE.length, sha256: digest(GLUE) },
    { name: 'swarm-node.core.wasm', bytes: CORE.length, sha256: digest(CORE) }
  ]
})
const GATEWAYS = ['https://one.example', 'https://two.example']

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fetch-local-node-'))
  await writeFile(join(dir, 'swarm-node.json'), MANIFEST('bafyexample'))
})
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

const bufferOf = (bytes: Buffer): ArrayBuffer => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer
const FILES: Record<string, Buffer> = { 'swarm-node.js': GLUE, 'swarm-node.core.wasm': CORE }

/** A gateway set where `answer` decides what each URL gives. */
function gateways (answer: (url: string) => Buffer | number) {
  return vi.fn(async (url: string, _init?: object) => {
    const given = answer(url)
    return typeof given === 'number'
      ? { ok: false, status: given, arrayBuffer: async () => new ArrayBuffer(0) }
      : { ok: true, status: 200, arrayBuffer: async () => bufferOf(given) }
  })
}

const served = (url: string): Buffer | number => FILES[url.split('/').pop() as string] ?? 404

describe('fetchLocalNode', () => {
  it('keeps files that match their pins, asks the directory by CID, and asks nobody again once they are there', async () => {
    const fetchImpl = gateways(served)
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, fetchImpl })).toEqual([])
    expect(await readFile(join(dir, 'swarm-node.js'))).toEqual(GLUE)
    expect(await readFile(join(dir, 'swarm-node.core.wasm'))).toEqual(CORE)
    expect(fetchImpl).toHaveBeenCalledWith('https://one.example/ipfs/bafyexample/swarm-node.js', expect.anything())
    const calls = fetchImpl.mock.calls.length
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, fetchImpl })).toEqual([])
    expect(fetchImpl.mock.calls.length).toBe(calls)
  })

  it('fetches again a file whose bytes were changed', async () => {
    await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, fetchImpl: gateways(served) })
    await writeFile(join(dir, 'swarm-node.core.wasm'), 'tampered')
    const fetchImpl = gateways(served)
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, fetchImpl })).toEqual([])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(await readFile(join(dir, 'swarm-node.core.wasm'))).toEqual(CORE)
  })

  it('goes to the next gateway when one fails or answers something else', async () => {
    const fetchImpl = gateways((url) => url.startsWith('https://one.example') ? Buffer.from('a fallback page') : served(url))
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, fetchImpl })).toEqual([])
    expect(await readFile(join(dir, 'swarm-node.js'))).toEqual(GLUE)
  })

  it('keeps nothing from a file whose hash differs on every gateway, and names each gateway', async () => {
    const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, fetchImpl: gateways((url) => url.endsWith('.wasm') ? Buffer.from('tampered') : served(url)) })
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain('swarm-node.core.wasm')
    expect(failures[0]).toContain('https://one.example')
    expect(failures[0]).toContain('https://two.example')
    expect(await readdir(dir)).toEqual(expect.arrayContaining(['swarm-node.js', 'swarm-node.json']))
    expect(await readdir(dir)).not.toContain('swarm-node.core.wasm')
    expect(await readdir(dir)).not.toContain('swarm-node.core.wasm.download')
  })

  it('gives the node up at its first file when every gateway answers an error, in one line that names each gateway', async () => {
    const fetchImpl = gateways(() => 503)
    const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, fetchImpl })
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain('swarm-node.js')
    expect(failures[0]).toContain('https://one.example: HTTP 503')
    expect(failures[0]).toContain('https://two.example: HTTP 503')
    expect(fetchImpl.mock.calls.map(([url]) => url.split('/').pop())).toEqual(['swarm-node.js', 'swarm-node.js'])
  })

  it('says why a request failed when fetch only says it did', async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect timed out'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) }) })
    const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [GATEWAYS[0] as string], dohEndpoints: ['https://doh.example/dns-query'], fetchImpl, addressFetch: vi.fn(async () => { throw new Error('unreachable') }) })
    expect(failures[0]).toContain('https://one.example: fetch failed (UND_ERR_CONNECT_TIMEOUT)')
  })

  describe('when no request reaches a gateway by its name', () => {
    const DOH = ['https://doh.example/dns-query']
    /** Gateways no request reaches by name (a network whose DNS hijacks them), and a DNS-over-HTTPS endpoint answering from `answers`. */
    const hijacked = (answers: Record<string, unknown>) => vi.fn(async (url: string, _init?: object) => {
      const asked = new URL(url)
      if (asked.host !== 'doh.example') throw new TypeError('fetch failed')
      const body = Buffer.from(JSON.stringify(answers[asked.searchParams.get('name') ?? ''] ?? { Status: 3 }))
      return { ok: true, status: 200, arrayBuffer: async () => bufferOf(body) }
    })
    const fromAddress = (answer: (url: string) => Buffer | number) => vi.fn(async (url: string, _address: string, _init?: object) => {
      const given = answer(url)
      return typeof given === 'number'
        ? { ok: false, status: given, arrayBuffer: async () => new ArrayBuffer(0) }
        : { ok: true, status: 200, arrayBuffer: async () => bufferOf(given) }
    })

    it('asks DNS-over-HTTPS for the gateway\'s address and fetches from that address', async () => {
      const fetchImpl = hijacked({ 'one.example': { Status: 0, Answer: [{ type: 5, data: 'alias.example.' }, { type: 1, data: '192.0.2.7' }] } })
      const addressFetch = fromAddress(served)
      expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, dohEndpoints: DOH, fetchImpl, addressFetch })).toEqual([])
      expect(await readFile(join(dir, 'swarm-node.core.wasm'))).toEqual(CORE)
      expect(fetchImpl).toHaveBeenCalledWith('https://doh.example/dns-query?name=one.example&type=A', expect.anything())
      expect(addressFetch).toHaveBeenCalledWith('https://one.example/ipfs/bafyexample/swarm-node.js', '192.0.2.7', expect.anything())
    })

    it('asks DNS-over-HTTPS once per gateway, not once per file', async () => {
      const fetchImpl = hijacked({ 'one.example': { Status: 0, Answer: [{ type: 1, data: '192.0.2.7' }] } })
      await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, dohEndpoints: DOH, fetchImpl, addressFetch: fromAddress(served) })
      expect(fetchImpl.mock.calls.filter(([url]) => url.startsWith('https://doh.example')).length).toBe(1)
    })

    it('still checks every hash of a file fetched from an address', async () => {
      const fetchImpl = hijacked({ 'one.example': { Status: 0, Answer: [{ type: 1, data: '192.0.2.7' }] }, 'two.example': { Status: 0, Answer: [{ type: 1, data: '192.0.2.8' }] } })
      const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, dohEndpoints: DOH, fetchImpl, addressFetch: fromAddress((url) => url.endsWith('.wasm') ? Buffer.from('tampered') : served(url)) })
      expect(failures).toEqual([expect.stringContaining('swarm-node.core.wasm')])
      expect(failures[0]).toContain('not the pinned file')
      expect(await readdir(dir)).not.toContain('swarm-node.core.wasm')
    })

    it('never asks DNS-over-HTTPS about a gateway that answered over HTTP', async () => {
      const fetchImpl = gateways(() => 503)
      const addressFetch = fromAddress(served)
      expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, dohEndpoints: DOH, fetchImpl, addressFetch })).toHaveLength(1)
      expect(fetchImpl.mock.calls.map(([url]) => new URL(url).host)).not.toContain('doh.example')
      expect(addressFetch).not.toHaveBeenCalled()
    })

    it('names both tries when DNS-over-HTTPS has no address either', async () => {
      const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, dohEndpoints: DOH, fetchImpl: hijacked({}), addressFetch: fromAddress(served) })
      expect(failures).toHaveLength(1)
      expect(failures[0]).toContain('https://one.example: fetch failed')
      expect(failures[0]).toContain('https://one.example by DNS-over-HTTPS: no address for one.example')
      expect(failures[0]).toContain('DNS status 3')
    })

    it('cuts off a download from an address that sends nothing, and says so', async () => {
      const fetchImpl = hijacked({ 'one.example': { Status: 0, Answer: [{ type: 1, data: '192.0.2.7' }] }, 'two.example': { Status: 0, Answer: [{ type: 1, data: '192.0.2.8' }] } })
      const addressFetch = vi.fn((_url: string, _address: string, init: { signal: AbortSignal }) => new Promise<never>((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))))
      const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, dohEndpoints: DOH, fetchImpl, addressFetch, stallMs: 50 })
      expect(failures).toHaveLength(1)
      expect(failures[0]).toContain('https://one.example by DNS-over-HTTPS: no data for 0.05 s')
      expect(failures[0]).toContain('https://two.example by DNS-over-HTTPS: no data for 0.05 s')
    })
  })

  it('does not ask a gateway again by address when it only sent nothing: it is down, not misdirected', async () => {
    const fetchImpl = vi.fn((_url: string, init?: object) => {
      const { signal } = init as { signal: AbortSignal }
      return new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    })
    const addressFetch = vi.fn()
    const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, dohEndpoints: ['https://doh.example/dns-query'], fetchImpl, addressFetch, stallMs: 50 })
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain('https://one.example: no data for 0.05 s')
    expect(failures[0]).not.toContain('DNS-over-HTTPS')
    expect(addressFetch).not.toHaveBeenCalled()
    expect(fetchImpl.mock.calls.map(([url]) => new URL(url).host)).toEqual(['one.example', 'two.example'])
  })

  it('says the node is not published, and asks nobody, while the manifest has a placeholder CID', async () => {
    await writeFile(join(dir, 'swarm-node.json'), MANIFEST('PLACEHOLDER-NOT-PUBLISHED'))
    const fetchImpl = gateways(served)
    const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, fetchImpl, local: '' })
    expect(failures).toEqual([notPublished('swarm-node')])
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  describe('from a local directory', () => {
    let source: string
    beforeEach(async () => {
      source = await mkdtemp(join(tmpdir(), 'fetch-local-node-source-'))
      await writeFile(join(source, 'swarm-node.js'), GLUE)
      await writeFile(join(source, 'swarm-node.core.wasm'), CORE)
    })
    afterEach(async () => { await rm(source, { recursive: true, force: true }) })

    it('copies the files, even while the CID is a placeholder, without the network', async () => {
      await writeFile(join(dir, 'swarm-node.json'), MANIFEST('PLACEHOLDER-NOT-PUBLISHED'))
      const fetchImpl = gateways(() => 500)
      expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', local: source, gateways: GATEWAYS, fetchImpl })).toEqual([])
      expect(fetchImpl).not.toHaveBeenCalled()
      expect(await readFile(join(dir, 'swarm-node.js'))).toEqual(GLUE)
    })

    it('still checks every hash', async () => {
      await writeFile(join(source, 'swarm-node.core.wasm'), 'tampered')
      const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', local: source, gateways: GATEWAYS, fetchImpl: gateways(() => 500) })
      expect(failures).toEqual([expect.stringContaining('swarm-node.core.wasm')])
      expect(await readdir(dir)).not.toContain('swarm-node.core.wasm')
    })

    it('reports a file the directory does not hold', async () => {
      await rm(join(source, 'swarm-node.js'))
      const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', local: source, gateways: GATEWAYS, fetchImpl: gateways(() => 500) })
      expect(failures).toEqual([expect.stringContaining('swarm-node.js')])
    })
  })
})

describe('fetchLocalNode against stand-in gateways', () => {
  const HOUR = 3_600_000
  const open: Server[] = []
  afterEach(async () => {
    for (const server of open.splice(0)) {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    }
  })

  /** A gateway on this machine; `requests` lists what it was asked for. */
  async function standIn (handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<{ url: string, requests: string[] }> {
    const requests: string[] = []
    const server = createServer((request, response) => {
      requests.push(request.url ?? '')
      handler(request, response)
    })
    open.push(server)
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
    return { url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, requests }
  }
  const refuses = (_request: IncomingMessage, response: ServerResponse): void => { response.writeHead(504).end() }
  const sendsNothing = (): void => {}
  const serves = (request: IncomingMessage, response: ServerResponse): void => {
    const file = FILES[(request.url ?? '').split('/').pop() ?? '']
    if (file === undefined) response.writeHead(404).end()
    else response.writeHead(200).end(file)
  }
  const stamp = async (): Promise<{ cid: string, at: number } | null> => readFile(join(dir, '.fetch-failed.json'), 'utf8').then((text) => JSON.parse(text) as { cid: string, at: number }, () => null)
  const DOH = ['https://doh.example/dns-query']

  it('gives a node up in one fast line when every gateway is down or silent, asks only for its first file, and stamps it', async () => {
    const refusing = await standIn(refuses)
    const silent = await standIn(sendsNothing)
    const started = Date.now()
    const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [refusing.url, silent.url], dohEndpoints: DOH, stallMs: 1000, now: () => 1000 })
    expect(Date.now() - started).toBeLessThan(5000)
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain('swarm-node.js')
    expect(failures[0]).toContain('bafyexample')
    expect(failures[0]).toContain(`${refusing.url}: HTTP 504`)
    expect(failures[0]).toContain(`${silent.url}: no data for 1 s`)
    expect(failures[0]).toContain('ORIVON_SWARM_NODE_DIR')
    expect(failures[0]).toContain('--retry')
    expect(refusing.requests).toEqual(['/ipfs/bafyexample/swarm-node.js'])
    expect(silent.requests).toEqual(['/ipfs/bafyexample/swarm-node.js'])
    expect(await stamp()).toEqual({ cid: 'bafyexample', at: 1000 })
    expect(await readdir(dir)).toEqual(expect.arrayContaining(['swarm-node.json', '.fetch-failed.json']))
  })

  it('skips a stamped node on the next run without asking anyone, until the retry time has passed', async () => {
    const refusing = await standIn(refuses)
    await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [refusing.url], dohEndpoints: DOH, now: () => 0 })
    const asked = refusing.requests.length
    const fetchImpl = vi.fn()
    const skipped = await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [refusing.url], dohEndpoints: DOH, fetchImpl, now: () => 5 * 60_000 })
    expect(skipped).toHaveLength(1)
    expect(skipped[0]).toMatch(/^skipped, as its files could not be fetched 5 min ago/)
    expect(skipped[0]).toContain('asked again in 6 h')
    expect(skipped[0]).toContain('--retry')
    expect(skipped[0]).toContain('ORIVON_SWARM_NODE_DIR')
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [refusing.url], dohEndpoints: DOH, fetchImpl, now: () => 6 * HOUR - 1 })).toHaveLength(1)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(refusing.requests).toHaveLength(asked)
    const serving = await standIn(serves)
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [serving.url], dohEndpoints: DOH, now: () => 6 * HOUR })).toEqual([])
    expect(await readFile(join(dir, 'swarm-node.core.wasm'))).toEqual(CORE)
    expect(await stamp()).toBeNull()
  })

  it('asks the gateway that answered first for the node\'s next files, so a dead one costs one wait and not one per file', async () => {
    const refusing = await standIn(refuses)
    const serving = await standIn(serves)
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [refusing.url, serving.url], dohEndpoints: DOH })).toEqual([])
    expect(refusing.requests).toEqual(['/ipfs/bafyexample/swarm-node.js'])
    expect(serving.requests).toEqual(['/ipfs/bafyexample/swarm-node.js', '/ipfs/bafyexample/swarm-node.core.wasm'])
  })

  it('asks again at once when the manifest names another CID', async () => {
    const refusing = await standIn(refuses)
    await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [refusing.url], dohEndpoints: DOH, now: () => 0 })
    await writeFile(join(dir, 'swarm-node.json'), MANIFEST('bafyanother'))
    const serving = await standIn(serves)
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [serving.url], dohEndpoints: DOH, now: () => 60_000 })).toEqual([])
    expect(serving.requests).toContain('/ipfs/bafyanother/swarm-node.js')
    expect(await stamp()).toBeNull()
  })

  it('asks regardless of a stamp when told to retry', async () => {
    const refusing = await standIn(refuses)
    await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [refusing.url], dohEndpoints: DOH, now: () => 0 })
    const serving = await standIn(serves)
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [serving.url], dohEndpoints: DOH, now: () => 60_000 })).toHaveLength(1)
    expect(serving.requests).toEqual([])
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [serving.url], dohEndpoints: DOH, retry: true, now: () => 60_000 })).toEqual([])
    expect(serving.requests).toEqual(['/ipfs/bafyexample/swarm-node.js', '/ipfs/bafyexample/swarm-node.core.wasm'])
    expect(await stamp()).toBeNull()
  })

  it('copies from a local directory whatever a stamp says, asking nobody, and clears the stamp', async () => {
    const refusing = await standIn(refuses)
    await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [refusing.url], dohEndpoints: DOH, now: () => 0 })
    const source = await mkdtemp(join(tmpdir(), 'fetch-local-node-source-'))
    try {
      await writeFile(join(source, 'swarm-node.js'), GLUE)
      await writeFile(join(source, 'swarm-node.core.wasm'), CORE)
      const asked = refusing.requests.length
      expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', local: source, gateways: [refusing.url], dohEndpoints: DOH, now: () => 60_000 })).toEqual([])
      expect(refusing.requests).toHaveLength(asked)
      expect(await readFile(join(dir, 'swarm-node.js'))).toEqual(GLUE)
      expect(await stamp()).toBeNull()
    } finally {
      await rm(source, { recursive: true, force: true })
    }
  })

  it('does not stamp, and does not try the files after it, when a later file is the one no gateway gives', async () => {
    const serving = await standIn((request, response) => (request.url?.endsWith('swarm-node.js') === true ? serves(request, response) : refuses(request, response)))
    const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [serving.url], dohEndpoints: DOH, now: () => 0 })
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain('swarm-node.core.wasm')
    expect(failures[0]).not.toContain('Not asked again')
    expect(await readFile(join(dir, 'swarm-node.js'))).toEqual(GLUE)
    expect(await stamp()).toBeNull()
  })

  it('never cuts off a gateway that keeps sending, however long the file takes', async () => {
    const slow = await standIn((_request, response) => {
      response.writeHead(200)
      const pieces = [0, 2, 4, 6, 8, 10].map((start, i, starts) => CORE.subarray(start, starts[i + 1]))
      const send = (): void => {
        const piece = pieces.shift()
        if (piece === undefined) { response.end(); return }
        response.write(piece)
        setTimeout(send, 200)
      }
      setTimeout(send, 200)
    })
    await writeFile(join(dir, 'swarm-node.js'), GLUE)
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [slow.url], dohEndpoints: DOH, stallMs: 700 })).toEqual([])
    expect(await readFile(join(dir, 'swarm-node.core.wasm'))).toEqual(CORE)
  })

  it('cuts off a gateway whose body stops half way', async () => {
    const stops = await standIn((_request, response) => {
      response.writeHead(200)
      response.write(CORE.subarray(0, 5))
    })
    await writeFile(join(dir, 'swarm-node.js'), GLUE)
    const failures = await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [stops.url], dohEndpoints: DOH, stallMs: 150 })
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain(`${stops.url}: no data for 0.15 s`)
    expect(await readdir(dir)).not.toContain('swarm-node.core.wasm.download')
  })

  it('leaves no stamp behind once the files are in place by any means', async () => {
    await writeFile(join(dir, '.fetch-failed.json'), JSON.stringify({ cid: 'bafyexample', at: 0 }))
    await writeFile(join(dir, 'swarm-node.js'), GLUE)
    await writeFile(join(dir, 'swarm-node.core.wasm'), CORE)
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: GATEWAYS, dohEndpoints: DOH, fetchImpl: vi.fn() })).toEqual([])
    expect(await stamp()).toBeNull()
  })

  it('asks again when the stamp is unreadable or dated in the future', async () => {
    const serving = await standIn(serves)
    await writeFile(join(dir, '.fetch-failed.json'), 'not json')
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [serving.url], dohEndpoints: DOH, now: () => 0 })).toEqual([])
    await rm(join(dir, 'swarm-node.js'))
    await writeFile(join(dir, '.fetch-failed.json'), JSON.stringify({ cid: 'bafyexample', at: 10 * HOUR }))
    expect(await fetchLocalNode({ directory: dir, name: 'swarm-node', gateways: [serving.url], dohEndpoints: DOH, now: () => 0 })).toEqual([])
    expect(await readFile(join(dir, 'swarm-node.js'))).toEqual(GLUE)
  })
})

describe('gatewaysFrom', () => {
  it('reads the gateways the IPFS package asks from its declaration, in order', async () => {
    const source = await readFile(join(process.cwd(), 'src/packages/ipfs/integration/declaration.ts'), 'utf8')
    expect(gatewaysFrom(source)).toEqual([...PACKAGE_GATEWAYS])
  })

  it('refuses a source with none', () => {
    expect(() => gatewaysFrom('export const x = 1')).toThrow(/no gateways/)
  })
})

describe('dohEndpointsFrom', () => {
  it('reads the DNS-over-HTTPS endpoints the verifier asks from endpoints.ts, in order', async () => {
    const source = await readFile(join(process.cwd(), 'src/main/verifier/endpoints.ts'), 'utf8')
    expect(dohEndpointsFrom(source)).toEqual([...DEFAULT_ENDPOINTS.dnsOverHttps])
  })

  it('refuses a source with none', () => {
    expect(() => dohEndpointsFrom('export const x = 1')).toThrow(/no DNS-over-HTTPS endpoints/)
  })
})

describe('exitCodeFor', () => {
  it('lets a package be built, without the node, while the manifest has no CID', () => {
    expect(exitCodeFor([notPublished('swarm-node')], true)).toBe(0)
    expect(exitCodeFor([notPublished('swarm-node')], false)).toBe(0)
  })

  it('fails a required fetch for any other failure, and only a required one', () => {
    expect(exitCodeFor(['could not get swarm-node.js: HTTP 503'], true)).toBe(1)
    expect(exitCodeFor([notPublished('swarm-node'), 'could not get swarm-node.js: HTTP 503'], true)).toBe(1)
    expect(exitCodeFor(['could not get swarm-node.js: HTTP 503'], false)).toBe(0)
    expect(exitCodeFor([], true)).toBe(0)
  })
})

describe('fetchLocalNodes', () => {
  let resources: string
  let packages: string
  const GLUE_B = Buffer.from('the second node glue')
  const GLUE_C = Buffer.from('the glue of a build a package pins')
  beforeEach(async () => {
    resources = await mkdtemp(join(tmpdir(), 'fetch-local-nodes-'))
    packages = await mkdtemp(join(tmpdir(), 'fetch-local-packages-'))
    for (const folder of ['swarm-node', 'other-node', 'lookup-relay-node', 'nym-tunnel', 'not-a-node-folder', 'tunnel-not', 'client-not', 'default-profile']) await mkdir(join(resources, folder))
    for (const folder of ['helios', 'plain', 'tests']) await mkdir(join(packages, folder))
    await writeFile(join(resources, 'swarm-node', 'swarm-node.json'), MANIFEST('bafyexample'))
    await writeFile(join(resources, 'other-node', 'other-node.json'), JSON.stringify({ cid: 'bafyother', name: 'other-node', files: [{ name: 'other-node.js', bytes: GLUE_B.length, sha256: digest(GLUE_B) }] }))
    await writeFile(join(resources, 'lookup-relay-node', 'lookup-relay-node.json'), JSON.stringify({ cid: 'bafylookup', name: 'lookup-relay-node', files: [] }))
    await writeFile(join(resources, 'nym-tunnel', 'nym-tunnel.json'), JSON.stringify({ cid: 'bafynym', name: 'nym-tunnel', files: [] }))
    await writeFile(join(packages, 'helios', 'gnosis-light-client.json'), JSON.stringify({ cid: 'bafygnosis', name: 'gnosis-light-client', files: [{ name: 'index.js', bytes: GLUE_C.length, sha256: digest(GLUE_C) }] }))
    // Files of a package that are not pin files: a name the folder rule refuses, and a folder that is not a package's file.
    await writeFile(join(packages, 'helios', 'hoodi-checkpoint.json'), '{}')
    await writeFile(join(packages, 'helios', 'client-not.json'), '{}')
    await mkdir(join(packages, 'plain', 'deeper-client.json'))
    await writeFile(join(resources, 'not-a-node-folder', 'not-a-node-folder.json'), '{}')
    await writeFile(join(resources, 'tunnel-not', 'tunnel-not.json'), '{}')
    await writeFile(join(resources, 'client-not', 'client-not.json'), '{}')
  })
  afterEach(async () => {
    await rm(resources, { recursive: true, force: true })
    await rm(packages, { recursive: true, force: true })
  })

  it('finds every folder named <name>-node, <name>-tunnel or <name>-client that holds its manifest, and every pin file of that name a package carries, a name of several words included', () => {
    expect(localNodeNames(resources, packages)).toEqual(['gnosis-light-client', 'lookup-relay-node', 'nym-tunnel', 'other-node', 'swarm-node'])
  })

  it('fetches the files of each node into its own folder', async () => {
    const fetchImpl = gateways((url) => url.endsWith('other-node.js') ? GLUE_B : url.endsWith('/index.js') ? GLUE_C : served(url))
    expect(await fetchLocalNodes({ resources, packages, gateways: GATEWAYS, fetchImpl, local: '' })).toEqual([])
    expect(await readFile(join(resources, 'other-node', 'other-node.js'))).toEqual(GLUE_B)
    expect(await readFile(join(resources, 'swarm-node', 'swarm-node.js'))).toEqual(GLUE)
    expect(fetchImpl).toHaveBeenCalledWith('https://one.example/ipfs/bafyother/other-node.js', expect.anything())
  })

  it('puts the files a package pins into the folder of resources that bears the build\'s name, and keeps no pin file there', async () => {
    const fetchImpl = gateways((url) => url.endsWith('other-node.js') ? GLUE_B : url.endsWith('/index.js') ? GLUE_C : served(url))
    expect(await fetchLocalNodes({ resources, packages, gateways: GATEWAYS, fetchImpl, local: '' })).toEqual([])
    expect(await readFile(join(resources, 'gnosis-light-client', 'index.js'))).toEqual(GLUE_C)
    expect(await readdir(join(resources, 'gnosis-light-client'))).toEqual(['index.js'])
    expect(fetchImpl).toHaveBeenCalledWith('https://one.example/ipfs/bafygnosis/index.js', expect.anything())
  })

  it('names a package\'s build in a failure as it names any other, and goes on to the others', async () => {
    const failures = await fetchLocalNodes({ resources, packages, gateways: GATEWAYS, fetchImpl: gateways((url) => url.endsWith('other-node.js') ? GLUE_B : url.endsWith('/index.js') ? 503 : served(url)), local: '' })
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatch(/^gnosis-light-client: could not get index\.js/)
    expect(await readFile(join(resources, 'swarm-node', 'swarm-node.js'))).toEqual(GLUE)
  })

  it('refuses a name pinned in two places, as two pin files would fill one folder', async () => {
    await mkdir(join(resources, 'gnosis-light-client'))
    await writeFile(join(resources, 'gnosis-light-client', 'gnosis-light-client.json'), JSON.stringify({ cid: 'bafyagain', name: 'gnosis-light-client', files: [] }))
    expect(() => localNodeNames(resources, packages)).toThrow(/gnosis-light-client is pinned twice/)
  })

  it('names the node a failure belongs to, and goes on to the others', async () => {
    const failures = await fetchLocalNodes({ resources, packages, gateways: GATEWAYS, fetchImpl: gateways((url) => url.endsWith('other-node.js') ? 503 : url.endsWith('/index.js') ? GLUE_C : served(url)), local: '' })
    expect(failures).toHaveLength(1)
    expect(failures.every((failure) => failure.startsWith('other-node: could not get other-node.js'))).toBe(true)
    expect(await readFile(join(resources, 'swarm-node', 'swarm-node.js'))).toEqual(GLUE)
  })

  it('reads each node\'s local directory from the variable named after it', () => {
    expect(dirVariable('swarm-node')).toBe('ORIVON_SWARM_NODE_DIR')
    expect(dirVariable('other-node')).toBe('ORIVON_OTHER_NODE_DIR')
    expect(dirVariable('nym-tunnel')).toBe('ORIVON_NYM_TUNNEL_DIR')
    expect(dirVariable('gnosis-light-client')).toBe('ORIVON_GNOSIS_LIGHT_CLIENT_DIR')
  })
})

describe('the Nym tunnel\'s manifest', () => {
  const resources = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'resources')
  const manifest = JSON.parse(readFileSync(join(resources, 'nym-tunnel', 'nym-tunnel.json'), 'utf8')) as { cid: string, name: string, files: Array<{ name: string, bytes: number, sha256: string }> }

  it('is found by the fetch script, in a folder the rule accepts', () => {
    expect(NODE_FOLDER.test('nym-tunnel')).toBe(true)
    expect(NODE_FOLDER.test('nym-tunnels')).toBe(false)
    expect(localNodeNames(resources)).toContain('nym-tunnel')
  })

  it('names itself like its folder, pins a CIDv1 directory, and pins each file by size and sha256', () => {
    expect(manifest.name).toBe('nym-tunnel')
    expect(manifest.cid).toMatch(/^bafy[a-z2-7]{50,}$/)
    expect(manifest.files.map((file) => file.name)).toEqual(['smolmix_wasm.js', 'smolmix_wasm_bg.wasm', 'smolmix_wasm.d.ts', 'LICENSE', 'THIRD_PARTY_LICENSES', 'README.md'])
    for (const file of manifest.files) {
      expect(Number.isInteger(file.bytes) && file.bytes > 0).toBe(true)
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
  })
})

describe('the Gnosis Chain light client\'s manifest, which the Helios package carries', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
  const manifest = JSON.parse(readFileSync(join(root, 'src', 'packages', 'helios', 'gnosis-light-client.json'), 'utf8')) as { cid: string, name: string, files: Array<{ name: string, bytes: number, sha256: string }> }

  it('is found by the fetch script, in a folder the rule accepts', () => {
    expect(NODE_FOLDER.test('gnosis-light-client')).toBe(true)
    expect(NODE_FOLDER.test('gnosis-light-clients')).toBe(false)
    expect(localNodeNames(join(root, 'resources'), join(root, 'src', 'packages'))).toContain('gnosis-light-client')
  })

  it('names itself like its folder, pins a published CIDv1 directory and pins each file the build runs by size and sha256', () => {
    expect(manifest.name).toBe('gnosis-light-client')
    expect(manifest.cid).toMatch(/^bafy[a-z2-7]{50,}$/)
    expect(manifest.files.map((file) => file.name)).toEqual(['index.js', 'index_bg.wasm', 'LICENSE'])
    for (const file of manifest.files) {
      expect(Number.isInteger(file.bytes) && file.bytes > 0).toBe(true)
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
  })
})

describe('the IPFS node\'s manifest', () => {
  const resources = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'resources')
  const manifest = JSON.parse(readFileSync(join(resources, 'ipfs-node', 'ipfs-node.json'), 'utf8')) as { cid: string, name: string, features: string[], files: Array<{ name: string, bytes: number, sha256: string }> }

  it('is found by the fetch script, names itself like its folder and pins each file the build runs by size and sha256', () => {
    expect(localNodeNames(resources)).toContain('ipfs-node')
    expect(manifest.name).toBe('ipfs-node')
    expect(manifest.cid).toMatch(/^bafy[a-z2-7]{50,}$/)
    expect(manifest.files.map((file) => file.name)).toEqual(['ipfs-node.js', 'ipfs-node.core.wasm', 'ipfs-node.core2.wasm', 'ipfs-node.core3.wasm', 'ipfs-node.core4.wasm', 'LICENSE-MIT', 'LICENSE-APACHE'])
    for (const file of manifest.files) {
      expect(Number.isInteger(file.bytes) && file.bytes > 0).toBe(true)
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
  })

  it('declares what the host starts the node with: the read side, publishing with sealed keys, and hole punching; the words the node answers a request with (`providers`, `ipns-put` and the others) are read from its health answer and are no manifest word', () => {
    expect(manifest.features).toEqual(['add', 'pin', 'car', 'publish', 'sealed-keys', 'punch'])
  })

  it('pins the build whose key, put, kept and providers routes answer on a start without --publish: its CID and the hash of the one file that differs from the build before it', () => {
    expect(manifest.cid).toBe('bafybeibfyawka6fqp62tix55af72nv3c3tecpfcjbkmkdbytgkwdwqsf44')
    const core = manifest.files.find((file) => file.name === 'ipfs-node.core.wasm')
    expect(core).toEqual({ name: 'ipfs-node.core.wasm', bytes: 18_383_110, sha256: '63f3be4ec211dc2c8163708c04c5d3547bd44107d195b4429462c86e585ba314' })
    const glue = manifest.files.find((file) => file.name === 'ipfs-node.js')
    expect(glue?.sha256).toBe('65e491baed9cf5cc523159007bc5f095bcb3fe1220edf09bab8ac6bc5b4607de')
    expect(manifest.files.filter((file) => file.name.startsWith('ipfs-node.core') && file.name !== 'ipfs-node.core.wasm').map((file) => file.sha256)).toEqual([
      '0951f6f06ceb2f8eeaf08cb8795d9c0d736c7ddbd0f59de907a7445cb74f4b44',
      '9f41ab2d3dd7205c7e11485e6dabf12283ea21a0e41e98c5c87491b8829c6043',
      'b2af96affe99d9933542ab583edce875939e92459b5796c61e2c6d029ba84cec'
    ])
  })
})
