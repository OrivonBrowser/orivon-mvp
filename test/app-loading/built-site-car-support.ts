// What src/packages/ipfs/e2e/e2e-built-site-car.test.ts needs beyond built-site-support.ts: the archive `orivon-sdk pack` wrote, given to the fixture gateway through its CAR route and walked back
// out of it block by block (every block checked against its CID, then the files read out of the blocks the way a gateway's client does), the addresses a site opened
// at `ipfs://<cid>` has, a shell launched with that gateway as its only source of IPFS content, and the pin record the profile holds for the site.
import { readFileSync } from 'node:fs'
import type { ElectronApplication, Page } from 'playwright'
import * as dagPb from '@ipld/dag-pb'
import { exporter } from 'ipfs-unixfs-exporter'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { CID_PATTERN, parsePinRecord } from '../../src/broker/policy/pin.js'
import type { PinRecord } from '../../src/broker/policy/pin.js'
import { nodeLoaderStorage } from '../../src/loader/cache/node-storage.js'
import { launchShell } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { expectationAt } from './built-site-support.js'
import type { Expectation } from './built-site-support.js'
import { ipfsGatewayEnv } from '../support/ipfs-gateway-names.js'

/** What `pack` printed and the build's expectation: the CID the archive's only root is. */
export interface CarExpectation extends Expectation {
  readonly cid: string
}

/** The expectation in `path`, with the CID `pack` printed, or why it is none. */
export function carExpectationAt (path: string): CarExpectation {
  const base = expectationAt(path)
  const cid = (JSON.parse(readFileSync(path, 'utf8')) as { cid?: unknown }).cid
  if (typeof cid !== 'string' || !CID_PATTERN.test(cid)) throw new Error(`${path} is no expectation of a packed site: it must hold cid (the CID pack printed, bafy...), and holds ${JSON.stringify(cid)}`)
  return { ...base, cid }
}

/** The origin a site at `ipfs://<cid>` runs at, which is the key its pin is stored under. */
export const originOfCid = (cid: string): string => `https://${cid}.ipfs.orivon`

/** What the person types for a page of the site: `path` is `/` or a folder's `/about/`. */
export const addressOfCid = (cid: string, path: string): string => `ipfs://${cid}${path}`

const PARTITION = 'built-site-car-e2e'

/** Gives the archive `bytes` to the gateway's CAR route (`/orivon/import`, behind the feature `car`): the status, and what it answered. */
export async function importArchive (gateway: string, bytes: Uint8Array): Promise<{ readonly status: number, readonly cid?: string, readonly blocks?: number, readonly bytes?: number, readonly text: string }> {
  const answer = await fetch(`${gateway}/orivon/import`, { method: 'POST', headers: { 'x-orivon-partition': PARTITION }, body: bytes as Uint8Array<ArrayBuffer> })
  const text = await answer.text()
  if (answer.status !== 200) return { status: answer.status, text }
  const body = JSON.parse(text) as { cid: string, blocks: number, bytes: number }
  return { status: 200, cid: body.cid, blocks: body.blocks, bytes: body.bytes, text }
}

/** What walking a root through a gateway found: the blocks it answered, and the ones it did not answer or answered with bytes that are not their CID. */
export interface Walked {
  readonly blocks: ReadonlyMap<string, Uint8Array>
  readonly missing: readonly string[]
  readonly wrong: readonly string[]
}

/** Every block the DAG under `root` reaches, asked of the gateway as a trustless client asks (`?format=raw`) and checked against its own CID. */
export async function walkThroughGateway (gateway: string, root: string): Promise<Walked> {
  const blocks = new Map<string, Uint8Array>()
  const missing: string[] = []
  const wrong: string[] = []
  const order = [CID.parse(root).toString()]
  const seen = new Set(order)
  for (const key of order) {
    const cid = CID.parse(key)
    const answer = await fetch(`${gateway}/ipfs/${key}?format=raw`)
    if (answer.status !== 200) { missing.push(key); continue }
    const bytes = new Uint8Array(await answer.arrayBuffer())
    const digest = await sha256.digest(bytes)
    if (!digest.bytes.every((byte, index) => byte === cid.multihash.bytes[index]) || digest.bytes.length !== cid.multihash.bytes.length) { wrong.push(key); continue }
    blocks.set(key, bytes)
    if (cid.code !== dagPb.code) continue
    for (const link of dagPb.decode(bytes).Links) {
      const next = link.Hash.toString()
      if (!seen.has(next)) { seen.add(next); order.push(next) }
    }
  }
  return { blocks, missing, wrong }
}

/** The bytes of the file at `path` (`/about/index.html`) under `root`, read out of `blocks` as an IPFS client reads a directory; undefined when the root holds no such file. */
export async function readFromArchive (blocks: ReadonlyMap<string, Uint8Array>, root: string, path: string): Promise<Buffer | undefined> {
  const store: Parameters<typeof exporter>[1] = {
    get: async function * (cid: CID) {
      const held = blocks.get(cid.toString())
      if (held === undefined) throw Object.assign(new Error(`block ${cid.toString()} is not held`), { code: 'ERR_NOT_FOUND' })
      yield held
    }
  }
  let entry
  try {
    entry = await exporter(`${root}${path}`, store)
  } catch {
    return undefined
  }
  if (entry.type !== 'file' && entry.type !== 'raw') return undefined
  const parts: Uint8Array[] = []
  for await (const chunk of entry.content()) parts.push(chunk)
  return Buffer.concat(parts)
}

/** The shell launched with `gateway` as its only source of IPFS content, its verifier host started and listening (false when it never reported). */
export async function launchOverGateway (gateway: string): Promise<{ readonly app: ElectronApplication, readonly chrome: Page, readonly listening: boolean }> {
  const { app, chrome } = await launchShell({ env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway) } })
  const listening = await waitFor(async () => await app.evaluate(() => {
    const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures
    seam?.start?.()
    return seam?.listening === true
  }), 20_000)
  return { app, chrome, listening }
}

/** The pin record the profile holds for the site at `origin`: the record the loader reads, nothing worked out here. */
export async function recordedPin (app: ElectronApplication, origin: string): Promise<PinRecord | null> {
  const userDataDir = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  return parsePinRecord(await nodeLoaderStorage(userDataDir).readPin(origin))
}
