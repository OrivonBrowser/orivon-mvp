// The Swarm node's chain, read through the browser's own Gnosis Chain light client, live and opt-in (ORIVON_SWARM_CHAIN_LIVE=1; CI never sets it).
// A bzz:// address starts the node the way a person's does; the test then reads the node's /chainstate over its loopback API (the port of the
// node's process that answers /health) and prints when each step came: the process, the API and the first /chainstate that answers. It then opens
// orivon://report and checks what the report says of the node, and looks through the profile for the key's password in plain text. The node's
// files are the ones the build pins, or the directory ORIVON_SWARM_NODE_DIR names (a build whose pins the manifest holds); the light client's,
// those the build pins or ORIVON_GNOSIS_LIGHT_CLIENT_DIR. Needs the e2e build first and the network.
//
//   node scripts/build/build-e2e.mjs && ORIVON_SWARM_CHAIN_LIVE=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-swarm-node-chain-state-live.test.ts
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { createFakeKeyring } from '../../src/main/passwords/dev-password-storage.js'
import { assertNoElectronSurvivors, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'

const LIVE = process.env['ORIVON_SWARM_CHAIN_LIVE'] === '1'
/** The manifest chunk of a published Swarm site: the address that makes the browser start its node. */
const CHUNK = '03b80b08353b288c08b161fcf0e904eff3001c88006bcc7087290929197eb69f'
const NODE_NAME = 'Orivon Swarm node'
/** How long the light client may take to sync from a checkpoint, and the node to read the chain once it has. */
const CHAIN_STATE_BY_MS = 300_000
/** How long the node is left alone after its first /chainstate, to count what it asks of the chain by itself. */
const QUIET_MS = 90_000

let app: ElectronApplication | undefined

afterAll(async () => {
  await app?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The loopback ports the node's process listens on: its API, and the peer-to-peer listener that also binds loopback. */
function loopbackPortsOf (pid: number): number[] {
  const lines = execFileSync('ss', ['-tlnpH'], { encoding: 'utf8' }).split('\n').filter((line) => line.includes(`pid=${String(pid)},`))
  const ports: number[] = []
  for (const line of lines) {
    const match = /^LISTEN\s+\d+\s+\d+\s+127\.0\.0\.1:(\d+)\s/.exec(line.trim())
    if (match?.[1] !== undefined) ports.push(Number(match[1]))
  }
  return ports
}

async function getJson (url: string, timeoutMs: number): Promise<{ status: number, body: unknown, ms: number }> {
  const started = Date.now()
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    const text = await response.text()
    let body: unknown = text
    try { body = JSON.parse(text) } catch { /* not JSON: the text is kept */ }
    return { status: response.status, body, ms: Date.now() - started }
  } catch {
    return { status: -1, body: undefined, ms: Date.now() - started }
  }
}

/** Every file under `dir`, with its bytes, for the search for a password in plain text. */
function* filesUnder (dir: string): Generator<{ path: string, bytes: Buffer }> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    let info
    try { info = statSync(path) } catch { continue }
    if (info.isDirectory()) yield* filesUnder(path)
    else if (info.size < 64 * 1024 * 1024) {
      try { yield { path, bytes: readFileSync(path) } } catch { /* a file that went away */ }
    }
  }
}

async function openReport (shell: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => shell.windows().some((w) => w.url().startsWith('orivon://report') && !w.isClosed()))).toBe(true)
  const page = shell.windows().find((w) => w.url().startsWith('orivon://report') && !w.isClosed()) as Page
  await page.waitForSelector('#report-what')
  return page
}

/** What the report would say of the node now: the description is changed so the preview, which main rebuilds after each change, is the one asked for. */
async function swarmNodeInReport (page: Page, description: string): Promise<SwarmNodeBlock> {
  await page.fill('#report-what', description)
  let block: SwarmNodeBlock | undefined
  expect(await waitFor(async () => {
    const report = JSON.parse(await page.locator('#report-preview').textContent() ?? '{}') as { diagnostics?: { swarmNode?: SwarmNodeBlock } | null, description?: string }
    block = report.diagnostics?.swarmNode
    return report.description === description && block !== undefined
  })).toBe(true)
  return block as SwarmNodeBlock
}

interface SwarmNodeBlock { chainConfigured: boolean, key: string, plainLeft: boolean, chainCalls: Record<string, Record<string, number>>, broadcasts: { allowed: number, refused: Record<string, number> }, storage: { purchases: Record<string, number>, batch: string } }

const totalCalls = (block: SwarmNodeBlock): number => Object.values(block.chainCalls).reduce((all, outcomes) => all + Object.values(outcomes).reduce((sum, count) => sum + count, 0), 0)

describe.skipIf(!LIVE)('the Swarm node reads /chainstate through the light client, live', () => {
  it('starts on a bzz:// address, reads the chain through the browser\'s light client, reports it without a key, and keeps its password out of the profile in plain text', async () => {
    const dir = process.env['ORIVON_GNOSIS_LIGHT_CLIENT_DIR']
    const nodeDir = process.env['ORIVON_SWARM_NODE_DIR']
    // No resolver rule hides the network: the light client asks the real beacon servers for its checkpoint, as an ordinary build's does.
    app = await launchElectron({
      appPath: '.',
      env: {
        ORIVON_SWARM_NODE_LOG: '1',
        ORIVON_ETH_LIGHT_CLIENT: 'on',
        // A keyring that encrypts reversibly stands in for the system's, so the password is sealed as it is for a person who has one.
        ORIVON_TEST_PASSWORD_KEYRING: '1',
        ...(dir === undefined ? {} : { ORIVON_GNOSIS_LIGHT_CLIENT_DIR: dir }),
        ...(nodeDir === undefined ? {} : { ORIVON_SWARM_NODE_DIR: nodeDir })
      }
    })
    expect(await waitFor(() => { try { findChrome(app as ElectronApplication); return true } catch { return false } })).toBe(true)
    const chrome = findChrome(app)
    const shell = app
    const userData = await shell.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    const started = Date.now()
    const at = (): number => Date.now() - started
    await clickAddressBarRetrying(chrome, `bzz://${CHUNK}`)

    const times: Record<string, number> = {}
    let base: string | undefined
    let state: { status: number, body: unknown, ms: number } | undefined
    expect(await waitFor(async () => {
      const pid = await shell.evaluate(({ app: electronApp }, wanted) => electronApp.getAppMetrics().find((entry) => entry.name === wanted || entry.serviceName === wanted)?.pid, NODE_NAME)
      if (pid === undefined) return false
      if (times['process'] === undefined) { times['process'] = at(); console.log(`[swarm-node chain live] +${String(at())} ms: the node is process ${String(pid)}`) }
      if (base === undefined) {
        for (const port of loopbackPortsOf(pid)) {
          if ((await getJson(`http://127.0.0.1:${String(port)}/health`, 3_000)).status === 200) { base = `http://127.0.0.1:${String(port)}`; break }
        }
        if (base === undefined) return false
      }
      const health = await getJson(`${base}/health`, 5_000)
      if (health.status !== 200) return false
      times['api'] ??= at()
      state = await getJson(`${base}/chainstate`, 25_000)
      if (state.status === 200) times['chainstate'] = at()
      else console.log(`[swarm-node chain live] +${String(at())} ms: /chainstate ${String(state.status)} after ${String(state.ms)} ms`)
      return state.status === 200
    }, CHAIN_STATE_BY_MS), `no /chainstate by ${String(CHAIN_STATE_BY_MS)} ms; the node's log:\n${mainOutput(shell).split('\n').filter((line) => line.includes('[swarm-node]')).slice(-25).join('\n')}`).toBe(true)

    const repeats: number[] = []
    for (let i = 0; i < 3; i++) repeats.push((await getJson(`${base as string}/chainstate`, 25_000)).ms)
    const body = state?.body as { block?: number, chainTip?: number } | undefined
    console.log(`[swarm-node chain live] steps (ms since the address was typed): ${JSON.stringify(times)}; first /chainstate answered in ${String(state?.ms)} ms: ${JSON.stringify(body)}; the next three took ${JSON.stringify(repeats)} ms`)
    expect(state?.status).toBe(200)
    expect(body?.block).toBeGreaterThan(0)

    const report = await openReport(shell, chrome)
    const swarmNode = await swarmNodeInReport(report, 'The Swarm node and its chain')
    console.log(`[swarm-node chain live] the report says, ${String(at())} ms after the address: ${JSON.stringify(swarmNode)}`)
    expect(Object.keys(swarmNode)).toEqual(['chainConfigured', 'key', 'plainLeft', 'chainCalls', 'broadcasts', 'storage'])
    expect(swarmNode.chainConfigured).toBe(true)
    expect(swarmNode.key).toBe('kept')
    expect(swarmNode.plainLeft).toBe(false)
    expect(swarmNode.chainCalls['blockNumber']?.['ok']).toBeGreaterThan(0)
    expect(JSON.stringify(swarmNode)).not.toMatch(/0x[0-9a-fA-F]{8}/)

    // What the node asks of the chain when nothing is asking of the node: the calls over a quiet stretch, which the router's bucket (64 a second, a burst of 256) must outlast.
    const before = totalCalls(swarmNode)
    const quietFrom = Date.now()
    await delay(QUIET_MS)
    const later = await swarmNodeInReport(report, 'The Swarm node and its chain, a quiet while later')
    const quietS = (Date.now() - quietFrom) / 1000
    console.log(`[swarm-node chain live] over ${quietS.toFixed(0)} s with nothing asked of the node: ${String(totalCalls(later) - before)} more calls (${((totalCalls(later) - before) / quietS).toFixed(2)} a second): ${JSON.stringify(later.chainCalls)}`)
    expect(Object.keys(later.chainCalls).every((name) => Object.values(later.chainCalls[name] ?? {}).every((count) => count >= 0))).toBe(true)
    expect((totalCalls(later) - before) / quietS, 'the node\'s calls stay under the router\'s refill').toBeLessThan(64)
    expect(later.chainCalls['other'], 'the node asked for nothing the host does not serve').toBeUndefined()

    // The password the vault holds, opened with the same stand-in keyring, appears in no file of the profile in plain text.
    const vault = JSON.parse(readFileSync(join(userData, 'swarm-node-key.json'), 'utf8')) as { secrets: Record<string, string> }
    const sealed = vault.secrets['swarm-node-key']
    expect(sealed).toBeDefined()
    const password = (await createFakeKeyring().decryptStringAsync(Buffer.from(sealed as string, 'base64'))).result
    expect(password).toMatch(/^[0-9a-f]{48}$/)
    await delay(500)
    const holders = [...filesUnder(userData)].filter((file) => file.bytes.includes(Buffer.from(password)) || file.bytes.includes(Buffer.from(password, 'hex')))
    expect(holders.map((file) => file.path), 'no file holds the password as text or as bytes').toEqual([])
    const keystore = readFileSync(join(userData, 'swarm-node', 'keys', 'swarm.key'), 'utf8')
    expect(JSON.parse(keystore)).toMatchObject({ version: 3, crypto: { cipher: 'aes-128-ctr', kdf: 'pbkdf2' } })
    const plainKeys = ['identity.json', 'signing.key'].filter((name) => { try { statSync(join(userData, 'swarm-node', name)); return true } catch { return false } })
    expect(plainKeys, 'the node wrote no key in plain hex').toEqual([])
    expect(mainOutput(shell)).not.toContain(password)
  }, CHAIN_STATE_BY_MS + QUIET_MS + 180_000)
})
