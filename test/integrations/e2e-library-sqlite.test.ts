// The SQLite engine every port carries is one shared library: a Web3site built as a port, which declares `sqlite3.wasm` by the
// hash the shim's bundler plugin states, opens a database through the engine, and the one copy this computer keeps for that hash
// is the file Orivon ships. The sites are bundled here as a port's build would (the plugin, then `shimAssets()` for the file and
// its declaration), served from a fixture IPFS gateway, installed through the first-visit question and visited a second time once
// pinned, because only a pinned site is served from its pin (where the library route lives).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-library-sqlite.test.ts
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'
import { afterAll, expect, it } from 'vitest'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { SQLITE_LIBRARY } from '../../src/main/libraries/builtin-sqlite.js'
import { orivonShimPlugin, shimAssets, shimTsconfigRaw } from '@orivon/shim'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { SQLITE_CONSUMER_ENTRY, SQLITE_MODULE, loadedTitle, sqliteConsumerSite } from '../apps/integrations/sqlite-consumer/site.mjs'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, closeElectronApp, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { answerAccepting, noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor, waitForTab } from '../support/smoke-helpers.mjs'

interface StoredLibrary { id: string, version: string, sha256: string, bytes: number, firstFetchMs: number, usedBy: string[] }

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const PIN_TIMEOUT_MS = 25_000
const LOAD_TIMEOUT_MS = 45_000
const SHA = SQLITE_LIBRARY.sha256

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The page script of a port, bundled with the shim's plugin the way a port's build does it. */
async function bundlePageScript (): Promise<Uint8Array> {
  const built = await esbuild.build({
    entryPoints: [SQLITE_CONSUMER_ENTRY], bundle: true, platform: 'browser', format: 'esm', target: 'es2022', write: false,
    absWorkingDir: REPO_ROOT, plugins: [orivonShimPlugin()], logLevel: 'silent', tsconfigRaw: shimTsconfigRaw
  })
  const [output] = built.outputFiles
  if (output === undefined) throw new Error('esbuild produced no output for the page script')
  return output.contents
}

const storeIndex = (userData: string): StoredLibrary[] => {
  const file = join(userData, 'libraries', 'index.json')
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { libraries: StoredLibrary[] }).libraries : []
}

/** Whether the site's pinned `sqlite3.wasm` and the store's copy are one file on disk, and how many names that file has. */
const linkedTo = (userData: string, origin: string): { shared: boolean, names: number } => {
  try {
    const pinned = statSync(join(userData, 'apps', originHash(origin), 'code', SQLITE_MODULE))
    const held = statSync(join(userData, 'libraries', `${SHA}.wasm`))
    return { shared: pinned.ino === held.ino && pinned.dev === held.dev, names: held.nlink }
  } catch {
    return { shared: false, names: 0 }
  }
}

const heldCopies = (userData: string): string[] => {
  const folder = join(userData, 'libraries')
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.wasm')).sort() : []
}

it('[app:sqlite-engine-from-shared-library] opens a database through the engine of sites that declare sqlite3.wasm as the shim states it, keeps that one file for all of them, and finds it again when it is held already', async () => {
  const [asset] = shimAssets()
  const declaration = asset?.library
  if (asset === undefined || declaration === undefined) throw new Error('the shim lists no library for sqlite3.wasm')
  const wasm = new Uint8Array(readFileSync(asset.path))
  // What Orivon ships is the file the port declared: the pinned hash, the declaration and the bytes agree before any page runs.
  expect(declaration.hash).toBe(SHA)
  expect(declaration.library).toBe(`${SQLITE_LIBRARY.id}@${SQLITE_LIBRARY.version}`)
  const script = await bundlePageScript()
  const gateway = await startFixtureGateway({
    a: sqliteConsumerSite({ label: 'sqlite-a', script, wasm, declaration }),
    b: sqliteConsumerSite({ label: 'sqlite-b', script, wasm, declaration })
  })
  try {
    const rootA = gateway.roots['a']!
    const rootB = gateway.roots['b']!
    expect(rootA).not.toBe(rootB)
    const env = { ORIVON_TEST_ETH_FIXTURES: '{}', ORIVON_TEST_IPFS_GATEWAYS: gateway.url }
    const originOf = (root: string): string => `https://${root}.ipfs.orivon`

    /** First visit pins the site; the second is served from the pin and is where the shared copy is kept or served. */
    const install = async (app: Parameters<typeof answerAccepting>[0], chrome: Parameters<typeof clickAddressBarRetrying>[0], userData: string, root: string): Promise<void> => {
      await clickAddressBarRetrying(chrome, `ipfs://${root}`)
      await answerAccepting(app)
      expect(await waitFor(() => existsSync(join(userData, 'apps', originHash(originOf(root)), 'pin.json')), PIN_TIMEOUT_MS)).toBe(true)
      await clickAddressBarRetrying(chrome, `ipfs://${root}/?pinned`)
      expect(await waitFor(() => (storeIndex(userData).find((entry) => entry.sha256 === SHA)?.usedBy ?? []).includes(originOf(root)), LOAD_TIMEOUT_MS)).toBe(true)
      const loaded = await waitForTab(chrome, { title: loadedTitle(SHA) }, LOAD_TIMEOUT_MS)
      expect(loaded.ok, JSON.stringify(loaded.info)).toBe(true)
      // The load that made the store take the file served it as pinned; the next load links it.
      await clickAddressBarRetrying(chrome, `ipfs://${root}/?pinned&again`)
      expect((await waitForTab(chrome, { title: loadedTitle(SHA) }, LOAD_TIMEOUT_MS)).ok).toBe(true)
    }
    const startProfile = async (seedProfile?: (dir: string) => void): ReturnType<typeof launchShell> => {
      const launched = await launchShell({ env, ...(seedProfile === undefined ? {} : { seedProfile }) })
      await stubNativeDialogs(launched.app)
      expect(await waitFor(async () => await launched.app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)).toBe(true)
      await waitForAddressBarStable(launched.chrome)
      return launched
    }

    // A profile that holds nothing: the first site brings its file, and the copy kept is the one Orivon ships.
    const { app, chrome } = await startProfile()
    try {
      const userData = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
      await install(app, chrome, userData, rootA)
      expect(heldCopies(userData)).toEqual([`${SHA}.wasm`])
      expect(readFileSync(join(userData, 'libraries', `${SHA}.wasm`))).toEqual(Buffer.from(wasm))
      expect(storeIndex(userData)).toMatchObject([{ id: SQLITE_LIBRARY.id, version: SQLITE_LIBRARY.version, sha256: SHA, usedBy: [originOf(rootA)] }])

      await install(app, chrome, userData, rootB)
      expect(heldCopies(userData)).toEqual([`${SHA}.wasm`])
      // Both sites pin the engine as the store's one file: no site holds a copy of its own on disk.
      expect(await waitFor(() => linkedTo(userData, originOf(rootB)).shared && linkedTo(userData, originOf(rootA)).shared, LOAD_TIMEOUT_MS)).toBe(true)
      expect(linkedTo(userData, originOf(rootA)).names).toBe(3)
      expect(storeIndex(userData)[0]?.usedBy.slice().sort()).toEqual([originOf(rootA), originOf(rootB)].sort())
      expect(await noNativeDialogs(app)).toEqual([])
    } finally {
      await closeElectronApp(app)
    }

    // A profile that holds the copy already: a site finds it, the record stays the one that was there, and the page still opens its database.
    const seededAt = 1
    const { app: seeded, chrome: seededChrome } = await startProfile((dir) => {
      mkdirSync(join(dir, 'libraries'), { recursive: true })
      writeFileSync(join(dir, 'libraries', `${SHA}.wasm`), wasm)
      writeFileSync(join(dir, 'libraries', 'index.json'), JSON.stringify({ version: 1, libraries: [{ id: SQLITE_LIBRARY.id, version: SQLITE_LIBRARY.version, sha256: SHA, bytes: wasm.byteLength, firstFetchMs: seededAt, usedBy: [] }] }))
    })
    try {
      const userData = await seeded.evaluate(({ app: electron }) => electron.getPath('userData'))
      await install(seeded, seededChrome, userData, rootA)
      expect(heldCopies(userData)).toEqual([`${SHA}.wasm`])
      expect(await waitFor(() => linkedTo(userData, originOf(rootA)).shared, LOAD_TIMEOUT_MS)).toBe(true)
      expect(storeIndex(userData)).toMatchObject([{ sha256: SHA, firstFetchMs: seededAt, usedBy: [originOf(rootA)] }])
    } finally {
      await closeElectronApp(seeded)
    }
  } finally {
    await gateway.close()
  }
}, QA_TEST_TIMEOUT_MS * 3)
