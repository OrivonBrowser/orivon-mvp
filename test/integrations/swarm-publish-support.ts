// What the specs of publishing to Swarm share: a stand-in for the Swarm node's API that records every request it is sent (a folder as a
// collection, a feed's manifest, the single-owner chunk of an update, and the reads that tell where a feed ends) and keeps the chunks it is
// given, the list of batches it reports, and a hold on the answer to an upload so a spec can look at the shell while one is under way.
import { createServer } from 'node:http'
import type { IncomingMessage, Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { keccak_256 as keccak } from '@noble/hashes/sha3.js'
import { bytesToHex } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { carOfDag } from '../../src/packages/ipfs/library/tests/car.test-helpers.js'
import { buildDag } from '../../src/packages/ipfs/library/tests/dag.test-helpers.js'
import { createFixtureNetwork } from '../apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { tarOf } from '../../src/packages/swarm/node-protocol/site-tar.js'
import { SWARM_API_PORT } from '../../src/packages/swarm/integration/declaration.js'
import { BATCH } from '../support/swarm-storage-support.js'
import { listSwarmNode } from '../support/swarm-fixture.js'
import { bytesOf, runCode } from './code-support.js'
import type { AppServer } from './code-support.js'

export { BATCH }

/** A request the node was sent, with the headers the publisher sets and the whole body. */
export interface Recorded {
  readonly method: string
  readonly path: string
  readonly query: URLSearchParams
  readonly headers: IncomingMessage['headers']
  readonly body: Buffer
}

export interface ListedBatch { usable: boolean, propagating: boolean, exists: boolean, depth: number, utilization: number, batchTTL: number }

export interface PublishNode {
  readonly origin: string
  readonly seen: Recorded[]
  /** The batches `/stamps` lists; none by default is an empty list. */
  batches: ListedBatch[]
  /** The chunks given to `/soc`, by address. */
  readonly chunks: Map<string, Uint8Array>
  /** The status the next uploads are answered with. */
  uploadStatus: number
  /** Holds the answer to every upload from now until the returned function is called. */
  hold: () => () => void
  /** The requests of one method and path prefix, in order. */
  posts: (prefix: string) => Recorded[]
  readonly close: () => Promise<void>
}

/** What a site that publishes to Swarm is granted: every group of the IPFS code (it keeps its folder there) and the reads and the publish group of the Swarm code. */
export const GRANTS = [
  { code: 'IPFS_0_2', groups: ['read', 'store', 'preview', 'publish', 'address'] },
  { code: 'SWARM_0_2', groups: ['read', 'publish'] }
]

/** A batch with room for a large site, lasting thirty days. */
export const ROOMY: ListedBatch = { usable: true, propagating: false, exists: true, depth: 22, utilization: 0, batchTTL: 30 * 86_400 }

const hexOf = (bytes: Uint8Array): string => bytesToHex(bytes).slice(2)

async function bodyOf (request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

export async function startPublishNode (port = 0): Promise<PublishNode> {
  const seen: Recorded[] = []
  const chunks = new Map<string, Uint8Array>()
  let held: Promise<void> | undefined
  const node = { origin: '', seen, batches: [{ ...ROOMY }], chunks, uploadStatus: 201 } as { -readonly [K in keyof PublishNode]: PublishNode[K] }
  const server: Server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      const method = request.method ?? 'GET'
      const body = await bodyOf(request)
      seen.push({ method, path: url.pathname, query: url.searchParams, headers: request.headers, body })
      const json = (status: number, value: unknown): void => { response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value)) }
      const [, route, first, second] = url.pathname.split('/')
      if (method === 'GET' && route === 'stamps') {
        json(200, { stamps: (node.batches ?? []).map((each) => ({ batchID: BATCH, bucketDepth: 16, ...each })) })
      } else if (method === 'POST' && route === 'bzz') {
        await held
        if (node.uploadStatus !== 201) json(node.uploadStatus, { message: 'the node refused the upload' })
        else json(201, { reference: hexOf(keccak(body)) })
      } else if (method === 'POST' && route === 'feeds') {
        json(201, { reference: hexOf(keccak(Buffer.from(`${first ?? ''}${second ?? ''}`))) })
      } else if (method === 'POST' && route === 'soc' && first !== undefined && second !== undefined) {
        const signature = url.searchParams.get('sig') ?? ''
        const id = Buffer.from(second, 'hex')
        const address = hexOf(keccak(Buffer.concat([id, Buffer.from(first, 'hex')])))
        chunks.set(address, Buffer.concat([id, Buffer.from(signature, 'hex'), body]))
        json(201, { reference: address })
      } else if (method === 'GET' && route === 'chunks' && first !== undefined) {
        const found = chunks.get(first)
        if (found === undefined) json(404, { message: 'not found' })
        else response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(Buffer.from(found))
      } else {
        json(404, { message: 'not found' })
      }
    })()
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve) })
  node.origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
  node.hold = () => {
    let release = (): void => {}
    held = new Promise<void>((resolve) => { release = resolve })
    return () => { release(); held = undefined }
  }
  node.posts = (prefix) => seen.filter((each) => each.method === 'POST' && each.path.startsWith(prefix))
  node.close = async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  return node as PublishNode
}

/** The files of a tar archive, by path, as the node would unpack the collection: every regular file with its bytes. */
export function filesOfTar (archive: Uint8Array): Record<string, string> {
  const files: Record<string, string> = {}
  const text = (from: number, to: number, at: number): string => Buffer.from(archive.subarray(at + from, at + to)).toString('utf8').replace(/\0.*$/s, '')
  let at = 0
  while (at + 512 <= archive.length && !archive.subarray(at, at + 512).every((byte) => byte === 0)) {
    const size = parseInt(text(124, 136, at), 8)
    const prefix = text(345, 500, at)
    const name = text(0, 100, at)
    files[prefix === '' ? name : `${prefix}/${name}`] = Buffer.from(archive.subarray(at + 512, at + 512 + size)).toString('utf8')
    at += 512 + Math.ceil(size / 512) * 512
  }
  return files
}

/** Everything a shell that publishes needs around it: the Swarm node stand-in, an IPFS node that holds what a page keeps, and a public gateway that is never to be reached. */
export interface World {
  readonly node: PublishNode
  /** The environment of a shell in this world: a test build that serves the Swarm node and the IPFS node from here and seals feed keys with a stand-in keyring. */
  readonly env: Record<string, string>
  readonly close: () => Promise<void>
}

export async function startWorld (): Promise<World> {
  const node = await startPublishNode()
  const ipfs = await startNamedGateway({}, { features: 'add,pin,car,provide,ipns', network: createFixtureNetwork() })
  const gateway = await startNamedGateway({})
  return {
    node,
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ...ipfsGatewayEnv(gateway),
      ORIVON_TEST_DOH: `${gateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: ipfs.url,
      ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500',
      ORIVON_TEST_PASSWORD_KEYRING: '1'
    },
    close: async () => { await Promise.all([node.close(), ipfs.close(), gateway.close()]) }
  }
}

export interface Shell { readonly app: ElectronApplication, readonly chrome: Page }

/** Closes a shell and keeps its profile, whose folder is returned, for a relaunch on what the first run wrote. */
export async function closeKeeping (shell: Shell): Promise<string> {
  const profile = profileDirOf(shell.app)
  if (profile === undefined) throw new Error('the shell has no profile folder to keep')
  await closeElectron(shell.app, { keepProfile: true })
  return profile
}

const CHUNK = 60_000

/** A site that keeps `files` in its own space as a folder, through the IPFS code's store group, and the content id it was answered. */
export async function keepFolder (site: AppServer, view: Page, files: Record<string, string | Uint8Array>): Promise<string> {
  const dag = await buildDag(files)
  const car = carOfDag(dag)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))
  const id = `folder-${dag.root.toString().slice(-8)}`
  const run = await runCode(site, view, 'IPFS_0_2', [
    { fn: 'importBegin', args: [id, car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: [id, bytesOf(chunk)] })),
    { fn: 'importEnd', args: [id] }
  ])
  expect(run.steps.at(-1)).toMatchObject({ ok: true, value: { cid: dag.root.toString() } })
  return dag.root.toString()
}

/** What a site that publishes to Swarm as the fourth code does is granted: its reads, its publish group and its keep group; the second code's feeds are the old codes' own. */
export const GRANTS_NEW = [
  { code: 'SWARM_0_4', groups: ['read', 'publish', 'keep'] },
  { code: 'SWARM_0_2', groups: ['read', 'publish'] }
]

/**
 * The world of a spec that publishes through the Swarm node's page: the stand-in node listens at the port the package's declaration lists, which the fixture page of the Swarm package
 * publishes to and the browser's own feeds reach, and the fixture packet takes the package's place. One runs at a time, as the only node there is on this computer.
 */
export async function startPageWorld (): Promise<World> {
  const page = await startSwarmPage()
  const ipfs = await startNamedGateway({}, { features: 'add,pin,car,provide,ipns', network: createFixtureNetwork() })
  const gateway = await startNamedGateway({})
  return {
    node: page.node,
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ...ipfsGatewayEnv(gateway),
      ORIVON_TEST_DOH: `${gateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: ipfs.url,
      ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500',
      ORIVON_TEST_PASSWORD_KEYRING: '1',
      ...page.env
    },
    close: async () => { await Promise.all([page.close(), ipfs.close(), gateway.close()]) }
  }
}

/** The Swarm node's page of a spec that needs one and nothing else of a publishing world: the stand-in node at the port the package's declaration lists, and the environment that takes the fixture packet's place. */
export async function startSwarmPage (): Promise<{ readonly node: PublishNode, readonly env: Record<string, string>, readonly close: () => Promise<void> }> {
  const node = await startPublishNode(SWARM_API_PORT)
  const listing = await listSwarmNode()
  return { node, env: listing.env, close: async () => { await node.close(); listing.dispose() } }
}

const PIECE = 900_000

/** The folder `files` as the one archive a site sends, and the id it is staged under on the page of `site`, brought over in pieces through the fourth code. Returns the id and the archive's size. */
export async function stageFolder (site: AppServer, view: Page, files: Record<string, string | Uint8Array>, id = `folder-${Math.random().toString(36).slice(2, 10)}`): Promise<{ id: string, bytes: number }> {
  const archive = tarOf(Object.entries(files).map(([path, bytes]) => ({ path, bytes: typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes })))
  return { id, bytes: await stageArchive(site, view, id, archive) }
}

/** Sends `archive` under `id` in pieces, and returns its size; a refusal of any piece fails the spec. */
export async function stageArchive (site: AppServer, view: Page, id: string, archive: Uint8Array): Promise<number> {
  const pieces: Uint8Array[] = []
  for (let at = 0; at < archive.length; at += PIECE) pieces.push(archive.subarray(at, at + PIECE))
  const run = await runCode(site, view, 'SWARM_0_4', [
    { fn: 'uploadBegin', args: [id, archive.length] },
    ...pieces.map((piece) => ({ fn: 'uploadChunk', args: [id, bytesOf(piece)] }))
  ])
  expect(run.steps.every((step) => step.ok), JSON.stringify(run.steps)).toBe(true)
  return archive.length
}
