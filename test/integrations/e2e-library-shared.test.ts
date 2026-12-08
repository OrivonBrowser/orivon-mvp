// A library two pinned Web3sites declare by the same hash is kept once on this computer and served to both, with the bytes
// each page gets unchanged; a private window never reads or writes the shared copies and its sites load their own. The sites
// are served from a fixture IPFS gateway as `https://<cid>.ipfs.orivon`, installed through the first-visit question, and
// visited a second time once pinned, because only a pinned site is served from its pin (where the library route lives).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-library-shared.test.ts
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { LIBRARY_MODULE, libraryWasm, librarySha256, librarySiteAFiles, librarySiteBFiles, loadedTitle } from '../apps/integrations/libraries/site.mjs'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, closeElectronApp, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { answerAccepting, noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

interface StoredLibrary { sha256: string, usedBy: string[] }

/** How long a write that must not happen is given to happen. */
const ABSENCE_SETTLE_MS = 2_000
const PIN_TIMEOUT_MS = 25_000
const LOAD_TIMEOUT_MS = 30_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/**
 * A profile whose first start added the package that reads `ipfs://`, kept for the private window: a private session adds no package, so what reads an address there is what
 * a normal start left in the profile it stands on, and an added row runs in a private window only once the person allows it there (`privateWindows`). No site is added to it,
 * so the private window's sites are the ones it loads for the first time.
 */
async function profileThatReadsIpfs (env: Record<string, string>): Promise<string> {
  const first = await launchShell({ env })
  const kept = profileDirOf(first.app) as string
  let added = false
  try {
    added = await waitFor(() => readInstalledEntries(kept).some((entry) => entry.type === 'protocol' && entry.key === 'ipfs'), 90_000)
  } finally {
    await closeElectron(first.app, { keepProfile: added })
  }
  expect(added, 'the first start added the package that reads ipfs://').toBe(true)
  const file = join(kept, 'integrations', 'installed.json')
  const record = JSON.parse(readFileSync(file, 'utf8')) as { entries: Array<{ origin?: string, type: string, key: string, privateWindows?: boolean }> }
  // Every row of the package: the reader reads for the rows of the person's load order that the package brings with it, and a private window holds only the rows allowed there.
  const origins = new Set(record.entries.filter((entry) => entry.type === 'protocol' && entry.key === 'ipfs').map((entry) => entry.origin))
  for (const entry of record.entries) if (origins.has(entry.origin)) entry.privateWindows = true
  writeFileSync(file, JSON.stringify(record))
  return kept
}

const storeIndex = (userData: string): StoredLibrary[] => {
  const file = join(userData, 'libraries', 'index.json')
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { libraries: StoredLibrary[] }).libraries : []
}

/** Whether the site's pinned module and the store's copy are one file on disk, and how many names that file has. */
const linkedTo = (userData: string, origin: string, sha256: string): { shared: boolean, names: number } => {
  try {
    const pinned = statSync(join(userData, 'apps', originHash(origin), 'code', LIBRARY_MODULE))
    const held = statSync(join(userData, 'libraries', `${sha256}.wasm`))
    return { shared: pinned.ino === held.ino && pinned.dev === held.dev, names: held.nlink }
  } catch {
    return { shared: false, names: 0 }
  }
}

const heldCopies = (userData: string): string[] => {
  const folder = join(userData, 'libraries')
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.wasm')).sort() : []
}

it('[app:library-served-by-hash] [app:library-module-pinned-as-one-file] keeps a library two pinned Web3sites declare once, holds it on disk as one file under both pins, serves it to both with the bytes unchanged, and never touches the store in a private window', async () => {
  const sha = librarySha256()
  const gateway = await startNamedGateway({ a: librarySiteAFiles(), b: librarySiteBFiles() })
  try {
    const rootA = gateway.roots['a']!
    const rootB = gateway.roots['b']!
    expect(rootA).not.toBe(rootB)
    const env = { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway)}

    // A person's profile: first visit to each site pins it, the second visit is served from the pin and shares the module.
    const { app, chrome } = await launchShell({ env })
    try {
      await stubNativeDialogs(app)
      expect(await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)).toBe(true)
      const userData = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
      await waitForAddressBarStable(chrome)

      const originOf = (root: string): string => `https://${root}.ipfs.orivon`
      const usedBy = (): string[] => [...(storeIndex(userData).find((entry) => entry.sha256 === sha)?.usedBy ?? [])].sort()
      const install = async (root: string): Promise<void> => {
        await clickAddressBarRetrying(chrome, `ipfs://${root}`)
        await answerAccepting(app)
        expect(await waitFor(() => existsSync(join(userData, 'apps', originHash(originOf(root)), 'pin.json')), PIN_TIMEOUT_MS)).toBe(true)
        // The first visit is not served from the pin; the second is, and that is where the shared copy is kept or served.
        await clickAddressBarRetrying(chrome, `ipfs://${root}/?pinned`)
        expect(await waitFor(() => usedBy().includes(originOf(root)), LOAD_TIMEOUT_MS)).toBe(true)
        const loaded = await waitForTab(chrome, { title: loadedTitle() }, LOAD_TIMEOUT_MS)
        expect(loaded.ok, JSON.stringify(loaded.info)).toBe(true)
        // The load that made the store take the file served it as pinned; the next load links it.
        await clickAddressBarRetrying(chrome, `ipfs://${root}/?pinned&again`)
        expect((await waitForTab(chrome, { title: loadedTitle() }, LOAD_TIMEOUT_MS)).ok).toBe(true)
      }

      await install(rootA)
      expect(heldCopies(userData)).toEqual([`${sha}.wasm`])
      expect(usedBy()).toEqual([originOf(rootA)])
      // The store took the site's own file, and the site's pinned file then became the store's: one file on disk.
      expect(await waitFor(() => linkedTo(userData, originOf(rootA), sha).shared, LOAD_TIMEOUT_MS)).toBe(true)
      expect(readFileSync(join(userData, 'libraries', `${sha}.wasm`))).toEqual(Buffer.from(libraryWasm()))

      await install(rootB)
      expect(heldCopies(userData)).toEqual([`${sha}.wasm`])
      expect(usedBy()).toEqual([originOf(rootA), originOf(rootB)].sort())
      expect(await waitFor(() => linkedTo(userData, originOf(rootB), sha).shared, LOAD_TIMEOUT_MS)).toBe(true)
      expect(linkedTo(userData, originOf(rootA), sha)).toEqual({ shared: true, names: 3 })

      // Both pages were handed the same bytes: each hashed what it fetched, and the title carries that hash.
      expect(await noNativeDialogs(app)).toEqual([])
    } finally {
      await closeElectronApp(app)
    }

    // A private window: the shared copies are neither read nor written, and the site loads its own file.
    let home = ''
    const { app: privateApp, chrome: privateChrome } = await launchShell({
      args: ['--orivon-private'],
      env,
      reuseProfile: await profileThatReadsIpfs(env),
      seedProfile: (dir: string) => {
        home = dir
        mkdirSync(join(dir, 'libraries'), { recursive: true })
        writeFileSync(join(dir, 'libraries', `${sha}.wasm`), libraryWasm())
        writeFileSync(join(dir, 'libraries', 'index.json'), JSON.stringify({ version: 1, libraries: [{ id: 'lib.add', version: '1.0.0', sha256: sha, bytes: libraryWasm().byteLength, firstFetchMs: 1, usedBy: [] }] }))
      }
    })
    try {
      await stubNativeDialogs(privateApp)
      expect(await waitFor(async () => await privateApp.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)).toBe(true)
      const session = await privateApp.evaluate(({ app: electron }) => electron.getPath('userData'))
      expect(session).not.toBe(home)
      const seeded = readFileSync(join(home, 'libraries', 'index.json'), 'utf8')
      await waitForAddressBarStable(privateChrome)
      await clickAddressBarRetrying(privateChrome, `ipfs://${rootA}`)
      await answerAccepting(privateApp).catch(() => undefined)
      // Pinned in the private profile or not, the shared copies stay out of it: visit again so a pinned site is served from its pin.
      if (await waitFor(() => existsSync(join(session, 'apps', originHash(`https://${rootA}.ipfs.orivon`), 'pin.json')), 15_000)) {
        await clickAddressBarRetrying(privateChrome, `ipfs://${rootA}/?pinned`)
      }
      const loaded = await waitForTab(privateChrome, { title: loadedTitle() }, LOAD_TIMEOUT_MS)
      expect(loaded.ok, JSON.stringify(loaded.info)).toBe(true)
      await delay(ABSENCE_SETTLE_MS)
      expect(existsSync(join(session, 'libraries'))).toBe(false)
      expect(readFileSync(join(home, 'libraries', 'index.json'), 'utf8')).toBe(seeded)
      expect(readdirSync(join(home, 'libraries')).sort()).toEqual(['index.json', `${sha}.wasm`].sort())
    } finally {
      await closeElectronApp(privateApp)
    }
  } finally {
    await gateway.close()
  }
}, QA_TEST_TIMEOUT_MS * 3)
