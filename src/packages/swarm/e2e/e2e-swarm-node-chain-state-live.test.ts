// The Swarm node's chain, read through the browser's own Gnosis Chain light client, live and opt-in (ORIVON_SWARM_CHAIN_LIVE=1; CI never sets it).
// A bzz:// address starts the node the way a person's does (the package's reader wakes the node's page); the test then reads the node's /chainstate over its loopback API (the port the
// package's declaration holds) and prints when each step came: the API and the first /chainstate that answers. It then reads the node's keystore and its sealed password in the node's page,
// and looks through the profile for the password in plain text. The node's files are the ones the build pins, or the directory ORIVON_SWARM_NODE_DIR names; the light client's, those the
// build pins or ORIVON_GNOSIS_LIGHT_CLIENT_DIR. Needs the e2e build first and the network.
//
//   node scripts/build/build-e2e.mjs && ORIVON_SWARM_CHAIN_LIVE=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-node-chain-state-live.test.ts
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import { delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { KEY_SECRET_NAME } from '../node/import-offered.js'
import { CHUNK, NODE_API, inNodePage, launchOnNetwork } from './swarm-node-page.test-helpers.js'

const LIVE = process.env['ORIVON_SWARM_CHAIN_LIVE'] === '1'
/** How long the light client may take to sync from a checkpoint, and the node to read the chain once it has. */
const CHAIN_STATE_BY_MS = 300_000

let app: ElectronApplication | undefined

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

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

/** In the node's page: the password its sealed copy opens to (the page asks the browser's secrets, as the node's start does), as lowercase hex, or null when nothing is sealed. */
const READ_PASSWORD = `(async () => {
  const sealed = window.localStorage.getItem(${JSON.stringify(KEY_SECRET_NAME)})
  if (sealed === null) return null
  const plain = await window.orivonIntegration.secrets.decrypt(Uint8Array.from(atob(sealed), (character) => character.charCodeAt(0)))
  return [...plain].map((byte) => byte.toString(16).padStart(2, '0')).join('')
})()`

/** In the node's page: every path its files hold, and the keystore's text. */
const READ_FILES = `(async () => {
  const request = (made) => new Promise((resolve, reject) => { made.onsuccess = () => resolve(made.result); made.onerror = () => reject(made.error) })
  const files = (await request(indexedDB.open('swarm-node'))).transaction('files', 'readonly').objectStore('files')
  const keystore = await request(files.get('keys/swarm.key'))
  return { keys: await request(files.getAllKeys()), keystore: keystore === undefined ? null : new TextDecoder().decode(keystore) }
})()`

describe.skipIf(!LIVE)('the Swarm node reads /chainstate through the light client, live', () => {
  it('starts on a bzz:// address, reads the chain through the browser\'s light client, and keeps its password out of the profile in plain text', async () => {
    const dir = process.env['ORIVON_GNOSIS_LIGHT_CLIENT_DIR']
    // No resolver rule hides the network: the light client asks the real beacon servers for its checkpoint, as an ordinary build's does.
    const launched = await launchOnNetwork({
      env: {
        ORIVON_SWARM_NODE_LOG: '1',
        ORIVON_ETH_LIGHT_CLIENT: 'on',
        // A keyring that encrypts reversibly stands in for the system's, so the password is sealed as it is for a person who has one.
        ORIVON_TEST_PASSWORD_KEYRING: '1',
        ...(dir === undefined ? {} : { ORIVON_GNOSIS_LIGHT_CLIENT_DIR: dir })
      }
    })
    app = launched.app
    const shell = launched.app
    const userData = await shell.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    const started = Date.now()
    const at = (): number => Date.now() - started
    await clickAddressBarRetrying(launched.chrome, `bzz://${CHUNK}`)

    const times: Record<string, number> = {}
    let state: { status: number, body: unknown, ms: number } | undefined
    expect(await waitFor(async () => {
      const health = await getJson(`${NODE_API}/health`, 5_000)
      if (health.status !== 200) return false
      times['api'] ??= at()
      state = await getJson(`${NODE_API}/chainstate`, 25_000)
      if (state.status === 200) times['chainstate'] = at()
      else console.log(`[swarm-node chain live] +${String(at())} ms: /chainstate ${String(state.status)} after ${String(state.ms)} ms`)
      return state.status === 200
    }, CHAIN_STATE_BY_MS), `no /chainstate by ${String(CHAIN_STATE_BY_MS)} ms; the browser's log of the node:\n${mainOutput(shell).split('\n').filter((line) => /swarm/i.test(line)).slice(-25).join('\n')}`).toBe(true)

    const repeats: number[] = []
    for (let i = 0; i < 3; i++) repeats.push((await getJson(`${NODE_API}/chainstate`, 25_000)).ms)
    const body = state?.body as { block?: number, chainTip?: number } | undefined
    console.log(`[swarm-node chain live] steps (ms since the address was typed): ${JSON.stringify(times)}; first /chainstate answered in ${String(state?.ms)} ms: ${JSON.stringify(body)}; the next three took ${JSON.stringify(repeats)} ms`)
    expect(state?.status).toBe(200)
    expect(body?.block).toBeGreaterThan(0)

    // The password the page sealed, opened through the browser's secrets with the same stand-in keyring, appears in no file of the profile in plain text.
    const password = await inNodePage<string | null>(shell, READ_PASSWORD)
    expect(password, 'the page sealed a password').not.toBeNull()
    expect(password).toMatch(/^[0-9a-f]{48}$/)
    await delay(500)
    const holders = [...filesUnder(userData)].filter((file) => file.bytes.includes(Buffer.from(password as string)) || file.bytes.includes(Buffer.from(password as string, 'hex')))
    expect(holders.map((file) => file.path), 'no file holds the password as text or as bytes').toEqual([])
    const files = await inNodePage<{ keys: string[], keystore: string | null }>(shell, READ_FILES)
    expect(files?.keystore, 'the page holds the key as a keystore').not.toBeNull()
    expect(JSON.parse(files?.keystore ?? '{}')).toMatchObject({ version: 3, crypto: { cipher: 'aes-128-ctr', kdf: 'pbkdf2' } })
    expect((files?.keys ?? []).filter((name) => name === 'identity.json' || name === 'signing.key' || name.endsWith('/identity.json') || name.endsWith('/signing.key')), 'the node wrote no key in plain hex').toEqual([])
    expect(mainOutput(shell)).not.toContain(password)
  }, CHAIN_STATE_BY_MS + 180_000)
})
