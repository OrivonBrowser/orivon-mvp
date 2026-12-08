// A profile an earlier version left (the IPFS node's repository in `ipfs-node/` and its key's secret sealed in `ipfs-node-key.json`) starts with the node's
// page holding that repository and that key, once, and the earlier files go only after the page said it holds them. Needs `npm run build`.
//
// The repository here is synthetic: files of the shapes the node keeps, which the page copies and never opens, so the move is judged without the node's component
// running. With a real repository from an earlier version and the secret that sealed its keys, the node's own reads are judged too:
//   ORIVON_EARLIER_NODE_DIR      a copy of that profile's `ipfs-node/` folder
//   ORIVON_EARLIER_NODE_SECRET   the secret that sealed its keys, in hex (the key file's content, read once from the earlier profile)
//   ORIVON_EARLIER_NODE_BLOCK    the CID of a block pinned in that repository, which the node then serves from its API port
//   ORIVON_EARLIER_NODE_BLOCK_BYTES   that block's length in bytes
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createCredentialVault } from '../../../main/standards/model-providers/credential-vault.js'
import { createFakeKeyring } from '../../../main/passwords/dev-password-storage.js'
import { EARLIER_NODE_FOLDER as PREVIOUS_FOLDER, EARLIER_NODE_KEY_FILE as PREVIOUS_KEY_FILE, EARLIER_NODE_KEY_ID as PREVIOUS_KEY_ID, EARLIER_NODE_STATE as MOVE_STATE_FILE } from '../earlier-node.js'
import { IPFS_ADDRESS, NODE_API_PORT, NODE_ENTRY } from '../node/declaration.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { assertNoElectronSurvivors, launchElectron } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import type { ElectronApplication } from 'playwright'

const SECRET = process.env['ORIVON_EARLIER_NODE_SECRET'] ?? 'cd'.repeat(24)
const EARLIER_DIR = process.env['ORIVON_EARLIER_NODE_DIR']
const BLOCK = process.env['ORIVON_EARLIER_NODE_BLOCK']
const MOVED_BY_MS = 60_000
// The launch, the wait for the move (MOVED_BY_MS) and the reads of the node page: more than vitest's 5 s default for a test.
const TEST_TIMEOUT_MS = 180_000

// The Swarm package's node page is `node.html` too, and which of the two pages starts first depends on the load of the run: the IPFS node's page is the one of the IPFS package's site.
const NODE_PAGE_URL = `https://${IPFS_ADDRESS}/${NODE_ENTRY}`

const SYNTHETIC: Readonly<Record<string, string>> = { 'blocks.db': 'blocks of the earlier node', 'keys.db': 'its sealed keys', 'blocks.db-wal': 'journal' }

/** What the node page's storage holds, read in the page: every file's path and size, from the origin's private file system. */
const LIST_STORAGE = `(async () => {
  const found = []
  const walk = async (directory, prefix) => {
    for await (const [name, handle] of directory.entries()) {
      if (handle.kind === 'directory') await walk(handle, prefix + name + '/')
      else found.push([prefix + name, (await handle.getFile()).size])
    }
  }
  await walk(await navigator.storage.getDirectory(), '')
  return found
})()`

describe('an earlier profile\'s IPFS node', () => {
  let app: ElectronApplication | undefined

  afterAll(async () => {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('moves into the node page once, and the earlier files go after the page holds them', async () => {
    let profile = ''
    app = await launchElectron({
      chrome: false,
      env: { ...REAL_IPFS_NODE, ORIVON_TEST_PASSWORD_KEYRING: '1' },
      seedProfile: async (dir: string) => {
        profile = dir
        await mkdir(join(dir, PREVIOUS_FOLDER), { recursive: true })
        if (EARLIER_DIR !== undefined) await cp(EARLIER_DIR, join(dir, PREVIOUS_FOLDER), { recursive: true })
        else for (const [name, text] of Object.entries(SYNTHETIC)) await writeFile(join(dir, PREVIOUS_FOLDER, name), text)
        const vault = createCredentialVault({ path: join(dir, PREVIOUS_KEY_FILE), storage: createFakeKeyring() })
        expect(await vault.put(PREVIOUS_KEY_ID, SECRET)).toBe(true)
      }
    })
    const state = join(profile, MOVE_STATE_FILE)
    await waitFor(async () => existsSync(state) && (JSON.parse(await readFile(state, 'utf8')) as { state?: string }).state === 'done', MOVED_BY_MS)

    // The earlier files are gone, and nothing of the secret is in the state file the move leaves.
    expect(existsSync(join(profile, PREVIOUS_FOLDER))).toBe(false)
    expect(existsSync(join(profile, PREVIOUS_KEY_FILE))).toBe(false)
    expect(await readFile(state, 'utf8')).not.toContain(SECRET)

    // The node page's storage holds the files, and the page holds the key sealed for itself, never plain.
    const held = await app.evaluate(async ({ webContents }, { script, url }) => {
      const host = webContents.getAllWebContents().find((contents) => contents.getURL() === url)
      return host === undefined ? undefined : await host.executeJavaScript(script) as Array<[string, number]>
    }, { script: LIST_STORAGE, url: NODE_PAGE_URL })
    expect(held, 'the node page runs').toBeDefined()
    if (EARLIER_DIR === undefined) expect((held ?? []).map(([path]) => path).sort()).toEqual(Object.keys(SYNTHETIC).sort())
    const sealed = await app.evaluate(async ({ webContents }, url) => await webContents.getAllWebContents().find((contents) => contents.getURL() === url)?.executeJavaScript('window.localStorage.getItem("key-secret")') as string | null, NODE_PAGE_URL)
    expect(sealed).not.toBeNull()
    expect(sealed).not.toContain(SECRET)
  }, TEST_TIMEOUT_MS)

  it.skipIf(EARLIER_DIR === undefined || BLOCK === undefined)('serves a block the earlier repository pinned, from its API port, as the earlier node did', async () => {
    const answer = await fetch(`http://127.0.0.1:${String(NODE_API_PORT)}/ipfs/${BLOCK ?? ''}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw' }, signal: AbortSignal.timeout(MOVED_BY_MS) })
    expect(answer.status).toBe(200)
    expect((await answer.arrayBuffer()).byteLength).toBe(Number(process.env['ORIVON_EARLIER_NODE_BLOCK_BYTES']))
  }, TEST_TIMEOUT_MS)
})
