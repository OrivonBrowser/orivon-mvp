// The real Swarm node, live and opt-in (ORIVON_SWARM_NODE_LIVE=1; CI never sets it). The node is the page of the Swarm package: it holds the node's API port from the browser's start and
// runs the node at the first connection it accepts, so each test launches the shell on the real network and reaches the node as the browser does. The node finds peers on the public network
// and answers a chunk request with bytes whose binary-merkle-tree hash is the address asked for, and a bzz:// address typed into the shell opens the site that chunk roots, from chunks the
// reader checked against their addresses. With the light client off, as a test launch has it, no chain source answers the node, which is ready and serves chunks all the same. The node's
// files are the ones the build pins, or the directory ORIVON_SWARM_NODE_DIR names (a build not yet published). Needs `node scripts/build/build-e2e.mjs` first, and the network:
//
//   ORIVON_SWARM_NODE_LIVE=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-node-live.test.ts
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { keccak256 } from 'viem'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { evaluateRetrying, findViewShowing, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { referenceCid } from '../../../protocols/swarm/reference.js'
import { SWARM_NODE_IDENTITY } from '../../../protocols/swarm-node/protocol.js'
import { verifyArtifact } from '../../../main/verifier/local-node-artifact.js'
import type { LocalNodeManifest } from '../../../main/verifier/local-node-artifact.js'
import { READY_PEERS } from '../node/readiness.js'
import { CHUNK, NODE_API, launchOnNetwork, nodeIsReady, nodeMemoryMb, peersOf } from './swarm-node-page.test-helpers.js'
import type { ElectronApplication } from 'playwright'

const LIVE = process.env['ORIVON_SWARM_NODE_LIVE'] === '1'
const READY_BY_MS = 75_000
const COMPONENT_DIR = process.env['ORIVON_SWARM_NODE_DIR'] ?? resolve('resources/swarm-node')

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

/** A chunk's address: keccak256 of its span and the root of the binary merkle tree over its payload, zero-padded to 4096 bytes in 128 segments. */
function chunkAddress (chunk: Uint8Array): string {
  const span = chunk.subarray(0, 8)
  const payload = new Uint8Array(4096)
  payload.set(chunk.subarray(8))
  let level: Uint8Array[] = Array.from({ length: 128 }, (_, index) => payload.subarray(index * 32, index * 32 + 32))
  while (level.length > 1) {
    const next: Uint8Array[] = []
    for (let index = 0; index < level.length; index += 2) {
      next.push(Buffer.from(keccak256(Buffer.concat([level[index] as Uint8Array, level[index + 1] as Uint8Array]), 'bytes')))
    }
    level = next
  }
  return keccak256(Buffer.concat([span, level[0] as Uint8Array])).slice(2)
}

describe.skipIf(!LIVE)('the Swarm node, live', () => {
  let app: ElectronApplication | undefined

  /** One browser at a time holds the node's API port, so each test ends its own. */
  afterEach(async () => {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    app = undefined
  })

  afterAll(async () => {
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('finds peers and serves a chunk whose hash is its address', async () => {
    const manifest = JSON.parse(readFileSync('resources/swarm-node/swarm-node.json', 'utf8')) as LocalNodeManifest
    const checked = await verifyArtifact(COMPONENT_DIR, manifest, SWARM_NODE_IDENTITY)
    expect(checked.ok, checked.ok ? '' : checked.reason).toBe(true)

    const launched = await launchOnNetwork()
    app = launched.app
    const started = Date.now()
    expect(await nodeIsReady(READY_BY_MS), 'the node answers /health once the first connection started it').toBe(true)
    const listeningMs = Date.now() - started
    const found = await waitFor(async () => await peersOf() >= READY_PEERS, READY_BY_MS)
    const readyMs = Date.now() - started
    const peers = await peersOf()

    const asked = Date.now()
    const response = await fetch(`${NODE_API}/chunks/${CHUNK}`, { signal: AbortSignal.timeout(20_000) })
    const chunkMs = Date.now() - asked
    const bytes = response.ok ? Buffer.from(await response.arrayBuffer()) : undefined
    const chainState = await fetch(`${NODE_API}/chainstate`, { signal: AbortSignal.timeout(30_000) }).then((answer) => answer.status).catch(() => -1)
    const memoryMb = await nodeMemoryMb(app)

    console.log(`[swarm-node live] ${JSON.stringify({ listeningMs, readyMs, peers, chunkMs, chainState, memoryMb })}`)
    expect(found, `the node reaches ${String(READY_PEERS)} peers`).toBe(true)
    expect(bytes, `the node answers the chunk ${CHUNK}`).toBeDefined()
    expect(bytes?.length).toBe(392)
    expect(chunkAddress(bytes as Buffer)).toBe(CHUNK)
    expect(hex((bytes as Buffer).subarray(0, 8))).toMatch(/^[0-9a-f]{16}$/)
    expect(memoryMb, 'the page that runs the node holds the node in less than 700 MB').toBeLessThan(700)
  }, 180_000)

  it('opens the site the manifest chunk roots, through the shell: the node starts on demand and the page loads from verified chunks', async () => {
    const launched = await launchOnNetwork()
    app = launched.app
    const { chrome } = launched
    const shell = launched.app
    const started = Date.now()
    await clickAddressBarRetrying(chrome, `bzz://${CHUNK}`)
    const cid = referenceCid(CHUNK)
    const shown = await waitForTab(chrome, { address: `bzz://${cid}/` })
    let view = findViewShowing(shell, chrome, `https://${cid}.bzz.orivon/`)
    // A first mount may end at "still finding peers, try again in a moment": the person types the address again, so the test does.
    const refusals: string[] = []
    let askedAt = Date.now()
    await waitFor(async () => {
      view = findViewShowing(shell, chrome, `https://${cid}.bzz.orivon/`)
      if (view === undefined) return false
      const seen = await evaluateRetrying(view, () => ({ title: document.title, words: document.body.innerText })).catch(() => ({ title: '', words: '' }))
      if (seen.title === '') return false
      if (!/^Cannot /.test(seen.title)) return true
      if (Date.now() - askedAt > 8_000) {
        refusals.push(seen.words.replace(/\s+/g, ' ').slice(0, 300))
        askedAt = Date.now()
        await clickAddressBarRetrying(chrome, `bzz://${CHUNK}`)
      }
      return false
    }, 85_000)
    if (refusals.length > 0) console.log(`[swarm-node live] the address was refused ${String(refusals.length)} time(s): ${JSON.stringify(refusals)}`)
    const page = view === undefined ? undefined : await evaluateRetrying(view, () => ({ title: document.title, text: document.body.innerText.length, words: document.body.innerText.slice(0, 600), origin: location.origin }))
    console.log(`[swarm-node live] page after ${String(Date.now() - started)} ms: ${JSON.stringify({ shown: shown.info, page })}`)
    expect(view).toBeDefined()
    expect(page?.origin).toBe(`https://${cid}.bzz.orivon`)
    expect(page?.title).not.toMatch(/^Cannot /)
    expect(page?.text).toBeGreaterThan(0)
  }, 180_000)
})
