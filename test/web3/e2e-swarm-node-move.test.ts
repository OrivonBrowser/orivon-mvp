// A profile an earlier version left (the Swarm node's folder in `swarm-node/`, holding a funded wallet's keystore and the stamp counters of a batch the person bought, and the
// keystore's password sealed in `swarm-node-key.json`) starts with the node's page holding that wallet and those counters, once, and the earlier files go only after the page
// opened the key. Needs `npm run build:e2e`.
//
// The folder here is synthetic: a keystore made with a known key and the files of the shapes the node keeps, which the page copies and never reads, so the move is judged
// without the node running. With a real folder from an earlier version, the node's own reads are judged too:
//   ORIVON_EARLIER_SWARM_DIR        a copy of that profile's `swarm-node/` folder
//   ORIVON_EARLIER_SWARM_PASSWORD   the password that opens its keystore, in hex (what the credential file held)
//   ORIVON_EARLIER_SWARM_ADDRESS    the wallet address the keystore names, `0x` and hex
//   ORIVON_EARLIER_SWARM_BATCH      the id of a batch the folder's stamp counters belong to, which the node then lists
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createCredentialVault } from '../../src/main/standards/model-providers/credential-vault.js'
import { createFakeKeyring } from '../../src/main/passwords/dev-password-storage.js'
import { SWARM_API_PORT } from '../../src/packages/swarm/integration/declaration.js'
import { addressOfKey, sealKey } from '../../src/packages/swarm/node/keystore.js'
import { MOVE_STATE_FILE, PREVIOUS_FOLDER, PREVIOUS_KEY_FILE } from '../../src/packages/swarm/main/move/previous-node.js'
import { PREVIOUS_KEY_ID } from '../../src/packages/swarm/main/move/previous-key.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../support/e2e-helpers.js'
import type { ElectronApplication } from 'playwright'

const EARLIER_DIR = process.env['ORIVON_EARLIER_SWARM_DIR']
const PASSWORD = process.env['ORIVON_EARLIER_SWARM_PASSWORD'] ?? 'ab'.repeat(24)
const REAL_ADDRESS = process.env['ORIVON_EARLIER_SWARM_ADDRESS']
const REAL_BATCH = process.env['ORIVON_EARLIER_SWARM_BATCH']
const MOVED_BY_MS = 60_000
const NOT_STARTED_FOR_MS = 15_000
// A test launches the browser and then waits for the move, so it takes the suite's launch time and the wait it makes, not vitest's 5 s default.
const TEST_TIMEOUT_MS = QA_TEST_TIMEOUT_MS + MOVED_BY_MS + NOT_STARTED_FOR_MS

const KEY = Uint8Array.from(Buffer.from('11'.repeat(32), 'hex'))
const BATCH = '9f'.repeat(32)
const STAMPS = 'stamp counters of the batch the person bought'

/** What the node page's storage holds, read in the page: every path, the keystore's text and the sealed password. */
const READ_STORAGE = `(async () => {
  const request = (made) => new Promise((resolve, reject) => { made.onsuccess = () => resolve(made.result); made.onerror = () => reject(made.error) })
  const db = await request(indexedDB.open('swarm-node'))
  const files = db.transaction('files', 'readonly').objectStore('files')
  const keystore = await request(files.get('keys/swarm.key'))
  return { keys: await request(files.getAllKeys()), keystore: keystore === undefined ? null : new TextDecoder().decode(keystore), sealed: window.localStorage.getItem('key-secret') }
})()`

interface Stored { keys: string[], keystore: string | null, sealed: string | null }

const nodePage = (app: ElectronApplication, script: string): Promise<Stored | undefined> => app.evaluate(async ({ webContents }, run) => {
  const host = webContents.getAllWebContents().find((contents) => contents.getURL().endsWith('/node.html'))
  return host === undefined ? undefined : await host.executeJavaScript(run) as Stored
}, script)

describe('an earlier profile\'s Swarm node', () => {
  let app: ElectronApplication | undefined

  afterAll(async () => {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('moves into the node page once: the page holds the earlier wallet and its stamp counters, and the earlier files go after it opened the key', async () => {
    let profile = ''
    app = await launchElectron({
      chrome: false,
      env: { ORIVON_TEST_PASSWORD_KEYRING: '1' },
      seedProfile: async (dir: string) => {
        profile = dir
        const folder = join(dir, PREVIOUS_FOLDER)
        await mkdir(join(folder, 'keys'), { recursive: true })
        await mkdir(join(folder, 'postage'), { recursive: true })
        if (EARLIER_DIR !== undefined) await cp(EARLIER_DIR, folder, { recursive: true })
        else {
          await writeFile(join(folder, 'keys', 'swarm.key'), await sealKey(KEY, PASSWORD))
          await writeFile(join(folder, 'postage', `${BATCH}.bin`), STAMPS)
          await writeFile(join(folder, 'chequebook.json'), '{}')
          await writeFile(join(folder, 'chunks.sqlite'), 'a chunk cache the move leaves out')
        }
        const vault = createCredentialVault({ path: join(dir, PREVIOUS_KEY_FILE), storage: createFakeKeyring() })
        expect(await vault.put(PREVIOUS_KEY_ID, PASSWORD)).toBe(true)
      }
    })
    const state = join(profile, MOVE_STATE_FILE)
    await waitFor(async () => existsSync(state) && (JSON.parse(await readFile(state, 'utf8')) as { state?: string }).state === 'done', MOVED_BY_MS)

    // The earlier files are gone, and nothing of the password is in the state file the move leaves.
    expect(existsSync(join(profile, PREVIOUS_FOLDER))).toBe(false)
    expect(existsSync(join(profile, PREVIOUS_KEY_FILE))).toBe(false)
    expect(await readFile(state, 'utf8')).not.toContain(PASSWORD)

    // The page's storage holds the keystore of the earlier wallet and the stamp counters, and the page holds the password sealed for itself, never plain.
    const held = await nodePage(app, READ_STORAGE)
    expect(held, 'the node page runs').toBeDefined()
    expect(held?.keys).toContain('keys/swarm.key')
    expect(held?.keys.some((path) => path.startsWith('postage/'))).toBe(true)
    expect(held?.keys).not.toContain('chunks.sqlite')
    expect(`0x${(JSON.parse(held?.keystore ?? '{}') as { address?: string }).address ?? ''}`).toBe(REAL_ADDRESS ?? addressOfKey(KEY))
    expect(held?.sealed).not.toBeNull()
    expect(held?.sealed).not.toContain(PASSWORD)
    expect(held?.keystore).not.toContain(PASSWORD)
  }, TEST_TIMEOUT_MS)

  it.skipIf(EARLIER_DIR === undefined || REAL_ADDRESS === undefined || REAL_BATCH === undefined)('starts the node with the earlier wallet\'s address and lists the earlier batch, as the earlier node did', async () => {
    const api = `http://127.0.0.1:${String(SWARM_API_PORT)}`
    let addresses: { ethereum?: string } = {}
    await waitFor(async () => {
      try {
        addresses = await (await fetch(`${api}/addresses`, { signal: AbortSignal.timeout(5_000) })).json() as typeof addresses
        return addresses.ethereum !== undefined
      } catch {
        return false
      }
    }, MOVED_BY_MS)
    expect(addresses.ethereum?.toLowerCase()).toBe((REAL_ADDRESS ?? '').toLowerCase())
    const stamps = await (await fetch(`${api}/stamps`, { signal: AbortSignal.timeout(MOVED_BY_MS) })).json() as { stamps?: Array<{ batchID?: string }> }
    expect((stamps.stamps ?? []).map((stamp) => stamp.batchID)).toContain(REAL_BATCH)
  }, TEST_TIMEOUT_MS)
})

describe('an earlier profile\'s Swarm node that cannot be moved', () => {
  let app: ElectronApplication | undefined

  afterAll(async () => {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('stays where it is, with the state saying so, and the node does not start, when its keystore does not open with the password the profile held', async () => {
    let profile = ''
    app = await launchElectron({
      chrome: false,
      env: { ORIVON_TEST_PASSWORD_KEYRING: '1' },
      seedProfile: async (dir: string) => {
        profile = dir
        await mkdir(join(dir, PREVIOUS_FOLDER, 'keys'), { recursive: true })
        await writeFile(join(dir, PREVIOUS_FOLDER, 'keys', 'swarm.key'), await sealKey(KEY, 'cd'.repeat(24)))
        const vault = createCredentialVault({ path: join(dir, PREVIOUS_KEY_FILE), storage: createFakeKeyring() })
        expect(await vault.put(PREVIOUS_KEY_ID, PASSWORD)).toBe(true)
      }
    })
    const state = join(profile, MOVE_STATE_FILE)
    await waitFor(() => existsSync(state), MOVED_BY_MS)
    expect(JSON.parse(await readFile(state, 'utf8'))).toEqual({ state: 'failed', why: 'key-not-opened' })
    expect(existsSync(join(profile, PREVIOUS_FOLDER, 'keys', 'swarm.key'))).toBe(true)
    expect(existsSync(join(profile, PREVIOUS_KEY_FILE))).toBe(true)

    // The browser's refusal is the door's "failed", never "none": the node page stays down, so it makes no wallet of its own beside the earlier one. The page's storage stays empty
    // and nothing answers on the node's API port, for as long as the page has to start the node in.
    const until = Date.now() + NOT_STARTED_FOR_MS
    while (Date.now() < until) {
      const held = await nodePage(app, READ_STORAGE)
      expect(held?.keys ?? [], 'the node page wrote nothing').toEqual([])
      expect(held?.sealed ?? null, 'the node page kept no password').toBeNull()
      const answered = await fetch(`http://127.0.0.1:${String(SWARM_API_PORT)}/addresses`, { signal: AbortSignal.timeout(2_000) }).then(() => true, () => false)
      expect(answered, 'the node did not start').toBe(false)
      await new Promise((resolve) => { setTimeout(resolve, 1_000) })
    }
    expect(JSON.parse(await readFile(state, 'utf8'))).toEqual({ state: 'failed', why: 'key-not-opened' })
  }, TEST_TIMEOUT_MS)
})
