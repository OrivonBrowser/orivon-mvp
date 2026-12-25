import { connect } from 'node:http2'
import { describe, expect, it } from 'vitest'
import { ETHEREUM_ENDPOINTS } from '../endpoints.js'
import { NotAnswered, QUAD9_PAUSE_MS, QUAD9_TRIES, askingAgain } from './quad9-again.js'

// Opt-in, live: ORIVON_LIVE_ETH=1 npx vitest run src/packages/helios/integration/tests/live-default-servers.test.ts
// It asks each default mainnet server what the browser needs of it, with no key: its host resolves on Quad9, the default
// secure DNS; an execution server says it is mainnet and proves an account at a recent block; a beacon server gives the
// finalized header a checkpoint is read from, and the light client's consensus server its light-client updates. Each server
// the light client talks to must also give its time, unredirected, which is how a wrong clock is measured.
// .github/workflows/eth-canary.yml runs it every night.

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
/** The ENS registry, an account every node can prove. */
const ACCOUNT = '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e'
/** A server behind a load balancer may refuse a recent block's proof from one backend and give it from the next, so one proof in these tries is what is asked. */
const PROOF_TRIES = 5
const REQUEST_MS = 20_000
/** Longest a resolution can take when Quad9 is slow to answer (quad9-again.ts). */
const RESOLVE_MS = QUAD9_TRIES * (REQUEST_MS + QUAD9_PAUSE_MS)
/** Longer than every request of one server's check running to its limit, so a hanging server fails with its refusals said. */
const SERVER_CHECK_MS = RESOLVE_MS + (1 + 2 * PROOF_TRIES) * REQUEST_MS + 30_000

// Written past the console, which the default reporter shows nothing of for a file whose tests all skip.
if (!LIVE) process.stderr.write('The default servers were not asked: skipped. Set ORIVON_LIVE_ETH=1 to ask them over the network.\n')

/** The DNS message that asks for the A records of `host` (RFC 1035). */
function question (host: string): Buffer {
  const header = Buffer.from([0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0])
  const labels = host.split('.').flatMap((label) => [Buffer.from([label.length]), Buffer.from(label)])
  return Buffer.concat([header, ...labels, Buffer.from([0, 0, 1, 0, 1])])
}

/** The offset just past the name that starts at `at`: labels up to an empty one, or up to a pointer to the rest. */
function afterName (message: Buffer, at: number): number {
  let next = at
  for (;;) {
    const length = message.readUInt8(next)
    if (length === 0) return next + 1
    if ((length & 0xc0) === 0xc0) return next + 2
    next += length + 1
  }
}

interface DnsAnswer { readonly rcode: number, readonly addresses: readonly string[] }

function readAnswer (message: Buffer): DnsAnswer {
  const addresses: string[] = []
  let at = afterName(message, 12) + 4
  for (let left = message.readUInt16BE(6); left > 0; left--) {
    at = afterName(message, at)
    const length = message.readUInt16BE(at + 8)
    if (message.readUInt16BE(at) === 1 && length === 4) addresses.push([...message.subarray(at + 10, at + 14)].join('.'))
    at += 10 + length
  }
  return { rcode: message.readUInt8(3) & 0x0f, addresses }
}

/** What Quad9's DNS-over-HTTPS says of `host`, asked as the browser asks it: an RFC 8484 message over HTTP/2, the only version Quad9 takes. */
async function askQuad9Once (host: string): Promise<DnsAnswer> {
  const session = connect('https://dns.quad9.net')
  try {
    return await new Promise((resolve, reject) => {
      session.on('error', reject)
      const request = session.request({ ':method': 'POST', ':path': '/dns-query', 'content-type': 'application/dns-message', accept: 'application/dns-message' }, { signal: AbortSignal.timeout(REQUEST_MS) })
      const chunks: Buffer[] = []
      let status: number | undefined
      request.on('error', (error) => { reject(error.name === 'AbortError' ? new NotAnswered('no answer in time') : error) })
      request.on('response', (headers) => { status = headers[':status'] })
      request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
      request.on('end', () => {
        if (status === 200) resolve(readAnswer(Buffer.concat(chunks)))
        else reject(new (status !== undefined && status >= 500 ? NotAnswered : Error)(`Quad9 answered HTTP ${String(status)}`))
      })
      request.end(question(host))
    })
  } finally {
    session.close()
  }
}

interface RpcAnswer { readonly result?: unknown, readonly refusal?: string }

/** One keyless JSON-RPC request. A redirect is a failure, as it is to the browser. */
async function ask (url: string, method: string, params: readonly unknown[]): Promise<RpcAnswer> {
  const response = await fetch(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(REQUEST_MS) })
  const text = await response.text()
  if (!response.ok) return { refusal: `HTTP ${String(response.status)} ${text.slice(0, 200)}` }
  const body = JSON.parse(text) as { result?: unknown, error?: { code?: number, message?: string } }
  return body.error === undefined ? { result: body.result } : { refusal: `JSON-RPC ${String(body.error.code)} ${body.error.message ?? ''}` }
}

/** Asks for a proof of `ACCOUNT` at the newest block's parent, named by its hash as the light client names a block. Why none was given, or nothing when one was. */
async function proofRefusal (url: string): Promise<string | undefined> {
  const head = await ask(url, 'eth_getBlockByNumber', ['latest', false])
  const blockHash = (head.result as { parentHash?: string } | undefined)?.parentHash
  if (blockHash === undefined) return `no newest block: ${head.refusal ?? 'an answer with no parent hash'}`
  const proof = await ask(url, 'eth_getProof', [ACCOUNT, [], { blockHash }])
  const nodes = (proof.result as { accountProof?: readonly unknown[] } | undefined)?.accountProof ?? []
  return nodes.length > 0 ? undefined : proof.refusal ?? 'an answer with no proof'
}

/** A GET of a beacon server's JSON; a redirect is a failure, as it is to the browser. */
async function beacon (base: string, path: string): Promise<{ status: number, body: { data?: unknown, finalized?: boolean } }> {
  const response = await fetch(new URL(path, base), { redirect: 'error', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(REQUEST_MS) })
  return { status: response.status, body: response.ok ? await response.json() as { data?: unknown, finalized?: boolean } : {} }
}

async function expectResolvesOnQuad9 (url: string): Promise<void> {
  const host = new URL(url).hostname
  const dns = await askingAgain(async () => await askQuad9Once(host), host)
  expect({ rcode: dns.rcode, resolved: dns.addresses.length > 0 }, `Quad9 on ${host}`).toEqual({ rcode: 0, resolved: true })
}

/** The servers the light client follows the chain through, whether the defaults name one or several. */
const CONSENSUS: readonly string[] = [ETHEREUM_ENDPOINTS.consensusRpc].flat()

describe.skipIf(!LIVE)('the default beacon servers, live', () => {
  it.each([...new Set([...CONSENSUS, ...ETHEREUM_ENDPOINTS.checkpointBeaconApis])])('%s resolves on Quad9 and gives what is asked of it', async (url) => {
    await expectResolvesOnQuad9(url)
    const header = await beacon(url, '/eth/v1/beacon/headers/finalized')
    expect({ status: header.status, finalized: header.body.finalized, data: header.body.data !== undefined }, 'finalized header').toEqual({ status: 200, finalized: true, data: true })
    if (!CONSENSUS.includes(url)) return
    for (const update of ['finality_update', 'optimistic_update']) {
      const answer = await beacon(url, `/eth/v1/beacon/light_client/${update}`)
      expect({ status: answer.status, data: answer.body.data !== undefined }, update).toEqual({ status: 200, data: true })
    }
  }, RESOLVE_MS + 5 * REQUEST_MS)
})

describe.skipIf(!LIVE)('the default execution servers, live', () => {
  it.each([...ETHEREUM_ENDPOINTS.executionRpcs])('%s resolves on Quad9, is mainnet and proves an account with no key', async (url) => {
    const host = new URL(url).hostname
    await expectResolvesOnQuad9(url)
    expect(await ask(url, 'eth_chainId', [])).toEqual({ result: '0x1' })
    const refusals: string[] = []
    for (let tried = 0; tried < PROOF_TRIES; tried++) {
      const refusal = await proofRefusal(url).catch((error: unknown) => String(error))
      if (refusal === undefined) break
      refusals.push(refusal)
    }
    console.log(`[default servers] ${host}: resolves on Quad9, mainnet, ${refusals.length < PROOF_TRIES ? 'proof given' : 'no proof'}${refusals.length === 0 ? '' : ` (refused ${String(refusals.length)} times: ${refusals.join('; ')})`}`)
    expect(refusals.length, refusals.join('; ')).toBeLessThan(PROOF_TRIES)
  }, SERVER_CHECK_MS)
})

/** Blocks from the newest back to where the light client no longer proves logs, and the widest stretch the resolver then asks of a server. */
const PAST_PROVEN = 8_000
const WIDEST = 9_000
/** The registry whose logs a `.og` name's history is read from. */
const OG_REGISTRY = '0x6023E55814DC00F094386d4eb7e17Ce49ab1A190'

describe.skipIf(!LIVE)('the default servers for logs, live', () => {
  it.each([...ETHEREUM_ENDPOINTS.logRpcs])('%s resolves on Quad9, is mainnet and gives a wide stretch of old logs with no key', async (url) => {
    await expectResolvesOnQuad9(url)
    expect(await ask(url, 'eth_chainId', [])).toEqual({ result: '0x1' })
    const newest = Number((await ask(url, 'eth_blockNumber', [])).result)
    const logs = async (toBlock: number): Promise<string | undefined> => {
      const answer = await ask(url, 'eth_getLogs', [{ address: OG_REGISTRY, fromBlock: `0x${(toBlock - WIDEST + 1).toString(16)}`, toBlock: `0x${toBlock.toString(16)}` }])
      return Array.isArray(answer.result) ? undefined : answer.refusal ?? 'an answer with no list of logs'
    }
    // The day before what is proven, and a month before it: a release's census may be that old.
    for (const toBlock of [newest - PAST_PROVEN, newest - 220_000]) {
      // As for a proof: one backend of a balanced server may refuse what the next one gives.
      const refusals: string[] = []
      for (let tried = 0; tried < PROOF_TRIES; tried++) {
        const refusal = await logs(toBlock).catch((error: unknown) => String(error))
        if (refusal === undefined) break
        refusals.push(refusal)
      }
      expect(refusals.length, refusals.join('; ')).toBeLessThan(PROOF_TRIES)
    }
  }, SERVER_CHECK_MS)
})

describe.skipIf(!LIVE)('the servers the light client reads the time from, live', () => {
  it.each([...ETHEREUM_ENDPOINTS.executionRpcs, ...CONSENSUS])('%s answers OPTIONS on its root with a Date header and no redirect', async (url) => {
    const response = await fetch(`${new URL(url).origin}/`, { method: 'OPTIONS', redirect: 'manual', signal: AbortSignal.timeout(REQUEST_MS) })
    expect(response.status < 300 || response.status >= 400, `HTTP ${String(response.status)}`).toBe(true)
    expect(Date.parse(response.headers.get('date') ?? '')).not.toBeNaN()
  }, SERVER_CHECK_MS)
})
