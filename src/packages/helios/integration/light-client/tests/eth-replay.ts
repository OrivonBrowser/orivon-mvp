// A recorded mainnet session, answered again: a beacon server, an execution server and an IPFS gateway on loopback, and a
// beacon server that says nothing. What the light client proves is signed, so a recording stays true; only its age moves,
// which a run sets with `clockOffsetMs` (and lends the package's page the same, `../../test-seam.ts`). `ORIVON_ETH_RECORD=1`
// asks the real servers instead for what the recording does not hold yet, and writes it; the servers prove only recent blocks, so a
// recording is made from nothing: delete the file, then run `e2e-eth-older-head.test.ts` and after it `older-head-replay.test.ts`, within ten minutes.
// Where the network blocks the gateway, the new recording is begun with the old one's `gateway` answer, which the site's own hash names.
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { createServer as createTlsServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

export const RECORDING_PATH = fileURLToPath(new URL('../../../../../../test/fixtures/eth-older-head/mainnet.json.gz', import.meta.url))
export const RECORDING = process.env['ORIVON_ETH_RECORD'] === '1'
const GENESIS_MS = 1_606_824_023_000
/** The selector of `resolveWithGateways`. */
const RESOLVE_WITH_GATEWAYS = '0xa1472844'

/** The process's own fetch, held before a light client replaces the global one with its own. */
const realFetch = globalThis.fetch

export const UPSTREAMS = {
  beacon: 'https://lodestar-mainnet.chainsafe.io',
  rpc: 'https://ethereum-rpc.publicnode.com',
  gateway: 'https://ipfs.filebase.io'
}

export interface Recorded { readonly status: number, readonly type: string, readonly body: string }

export interface Recording {
  /** A finalized block root the recording's light client starts from. */
  root: string
  /** Every answer but the finality updates, by what was asked. */
  answers: Record<string, Recorded>
  /** The finality updates, oldest first: one for each time finality advanced while recording. */
  updates: Recorded[]
}

/** The call that reads the content hash of the recorded name through ENS's Universal Resolver. */
export function recordedCall (recording: Recording): { readonly to: string, readonly data: string } {
  const asked = 'rpc eth_createAccessList '
  const key = Object.keys(recording.answers).find((each) => each.startsWith(`${asked}[{"data":"${RESOLVE_WITH_GATEWAYS}`))
  if (key === undefined) throw new Error('the recording holds no read of a name')
  return (JSON.parse(key.slice(asked.length)) as [{ to: string, data: string }])[0]
}

/** The CID of the site that name points at, as the recording's gateway served it. */
export function recordedSite (recording: Recording): string {
  const cid = Object.keys(recording.answers).map((key) => /^gateway \/ipfs\/(\w+)/.exec(key)?.[1]).find((each) => each !== undefined)
  if (cid === undefined) throw new Error('the recording holds no site')
  return cid
}

export async function loadRecording (): Promise<Recording> {
  if (RECORDING && !existsSync(RECORDING_PATH)) {
    const { data } = await (await realFetch(`${UPSTREAMS.beacon}/eth/v1/beacon/headers/finalized`)).json() as { data: { root: string } }
    return { root: data.root, answers: {}, updates: [] }
  }
  return JSON.parse(gunzipSync(await readFile(RECORDING_PATH)).toString('utf8')) as Recording
}

export async function saveRecording (recording: Recording): Promise<void> {
  await writeFile(RECORDING_PATH, gzipSync(JSON.stringify(recording), { level: 9 }))
}

interface FinalityBody { data: { attested_header: { beacon: { slot: string } }, finalized_header: { beacon: { slot: string } } } }
const finality = (update: Recorded): FinalityBody['data'] => (JSON.parse(Buffer.from(update.body, 'base64').toString('utf8')) as FinalityBody).data
const finalizedSlot = (update: Recorded): string => finality(update).finalized_header.beacon.slot

/** The time the block of update `index` was made, in ms. */
export function attestedAt (recording: Recording, index = 0): number {
  return GENESIS_MS + Number(finality(recording.updates[index]!).attested_header.beacon.slot) * 12_000
}

export type Role = 'beacon' | 'rpc' | 'gateway'

const recorded = (status: number, type: string, body: Buffer): Recorded => ({ status, type, body: body.toString('base64') })

async function ask (url: string, init?: RequestInit): Promise<Recorded> {
  const response = await realFetch(url, { ...init, signal: AbortSignal.timeout(60_000) })
  return recorded(response.status, response.headers.get('content-type') ?? 'application/json', Buffer.from(await response.arrayBuffer()))
}

export interface Replay {
  /** The answer to a request, as the recording holds it; `undefined` when it holds none. */
  answer: (role: Role, path: string, body: string, accept: string) => Promise<Recorded | undefined>
  /** Which finality update is served. */
  step: number
  /** What was asked and not held. */
  readonly missing: string[]
}

export function replay (recording: Recording): Replay {
  const missing: string[] = []
  const one = async (key: string, upstream: () => Promise<Recorded>): Promise<Recorded | undefined> => {
    const held = recording.answers[key]
    if (held !== undefined) return held
    if (!RECORDING) { missing.push(key); return undefined }
    const answer = await upstream()
    if (answer.status === 200) recording.answers[key] = answer
    return answer
  }
  const session: Replay = {
    step: 0,
    missing,
    answer: async (role, path, body, accept) => {
      if (role === 'beacon' && path.endsWith('/finality_update')) {
        const held = recording.updates[session.step]
        if (!RECORDING || held !== undefined) return held
        const answer = await ask(`${UPSTREAMS.beacon}${path}`)
        // A later step is one finality has advanced past: until then the servers give the one before again.
        if (answer.status === 200 && finalizedSlot(answer) !== (session.step === 0 ? '' : finalizedSlot(recording.updates[session.step - 1]!))) recording.updates[session.step] = answer
        return answer
      }
      if (role === 'beacon') return await one(`beacon ${path}`, async () => await ask(`${UPSTREAMS.beacon}${path}`))
      if (role === 'gateway') return await one(`gateway ${path} ${accept}`, async () => await ask(`${UPSTREAMS.gateway}${path}`, { headers: { accept } }))
      const parsed = JSON.parse(body) as unknown
      const calls = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{ id: unknown, method: string, params?: unknown }>
      const results: unknown[] = []
      for (const call of calls) {
        const held = await one(`rpc ${call.method} ${JSON.stringify(call.params ?? [])}`, async () => await ask(UPSTREAMS.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...call, id: 1 }) }))
        if (held === undefined) return undefined
        results.push({ ...JSON.parse(Buffer.from(held.body, 'base64').toString('utf8')) as object, id: call.id })
      }
      return recorded(200, 'application/json', Buffer.from(JSON.stringify(Array.isArray(parsed) ? results : results[0])))
    }
  }
  return session
}

export interface ReplayServers {
  readonly session: Replay
  /** A beacon server that takes a connection and says nothing. */
  readonly silent: string
  readonly beacon: string
  readonly rpc: string
  /** The port that answers over HTTPS for the first gateway the IPFS reader's declaration names. */
  readonly gatewayPort: number
  close: () => void
}

async function listen (server: Server): Promise<number> {
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

/** `gateway`: the certificate the gateway answers under, valid for the names it stands for. */
export async function startReplayServers (recording: Recording, clockOffsetMs: number, gateway: { readonly cert: string, readonly key: string }): Promise<ReplayServers> {
  const session = replay(recording)
  const serve = (role: Role) => (request: IncomingMessage, response: ServerResponse): void => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      response.setHeader('date', new Date(Date.now() + clockOffsetMs).toUTCString())
      if (request.method === 'OPTIONS') { response.writeHead(204).end(); return }
      session.answer(role, request.url ?? '', Buffer.concat(chunks).toString('utf8'), request.headers.accept ?? '').then((answer) => {
        if (answer === undefined) response.writeHead(404, { 'content-type': 'application/json' }).end('{"message":"not recorded"}')
        else response.writeHead(answer.status, { 'content-type': answer.type }).end(Buffer.from(answer.body, 'base64'))
      }, () => { response.writeHead(502).end() })
    })
  }
  const servers = [createServer(() => {}), createServer(serve('beacon')), createServer(serve('rpc')), createTlsServer({ cert: gateway.cert, key: gateway.key }, serve('gateway'))] as const
  const [silent, beacon, rpc, gatewayPort] = await Promise.all(servers.map(listen))
  const at = (port: number | undefined): string => `http://127.0.0.1:${String(port)}`
  return {
    session,
    silent: at(silent),
    beacon: at(beacon),
    rpc: at(rpc),
    gatewayPort: gatewayPort!,
    close: () => { for (const server of servers) { server.closeAllConnections(); server.close() } }
  }
}
