// `orivon.fetch` over `ipfs://` content: an address on `ipfs://` is read and its bytes are checked against the content address, a file of a
// folder and a path the content lacks (an answer, a 404, checked) are read too, a name whose record names that content is checked as well,
// and bytes that fail their check are never answered as a Response: they are unavailable with the kind of page a tab would show, and nothing
// is asked. The sites and the names are the fixture gateway's and the verifier's test seam; nothing leaves the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-orivon-fetch-ipfs-content.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, findViewShowing } from '../../../../test/support/smoke-helpers.mjs'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { visit } from '../../../../test/support/qa-helpers.js'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { appManifest, grantApp, pageCall, startAppServer } from '../../../../test/app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { launchPhase, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { readAddress } from '../../../../test/capabilities/orivon-fetch-support.js'
import type { Read } from '../../../../test/capabilities/orivon-fetch-support.js'

const TEST_TIMEOUT_MS = 900_000
const SETUP_TIMEOUT_MS = 300_000

const HOME = 'fetch-home.eth'
const FLIPPED = 'fetch-flipped.eth'

const page = (title: string, body = title): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${body}</body>` })

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

let rig: Rig
let app: ElectronApplication
let chrome: Page
let granted: AppServer
let homeRoot = ''

const open = async (server: AppServer): Promise<Page> => (findViewShowing(app, chrome, `${server.origin}/`) as Page | undefined) ?? await visit(app, chrome, `${server.origin}/`)

/** A read from the page of `server`, which must be open. */
const read = async (server: AppServer, view: Page, input: string, init: { method?: string, headers?: { range?: string } } | null = null, wantBody = true): Promise<Read> =>
  await pageCall(server, view, readAddress, input, init, wantBody)

const SITES = {
  home: { ...page('fetch home'), 'a.txt': 'alpha text\n', 'deep/b.txt': 'bravo text\n' },
  flipped: page('fetch flipped')
}

beforeAll(async () => {
  rig = await startRig({ ...SITES }, {})
  homeRoot = rig.gateway.roots['home']!
  rig.gateway.tamper('flipped', 'index.html')
  app = await launchPhase(rig, {
    names: { [HOME]: 'home', [FLIPPED]: 'flipped' },
    env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_NAMES_IN_PLACE_OF: 'https://ens.orivon.eth#ens' }
  })
  await stubNativeDialogs(app)
  chrome = findChrome(app)
  // A page the person granted `fetch` at registration, the one every read below is made from.
  granted = await startAppServer()
  await grantApp(app, granted.origin, appManifest('fetch-caller', { fetch: {} }), [{ capability: 'fetch', patterns: [] }])
}, SETUP_TIMEOUT_MS)

it('[app:orivon-fetch-says-when-content-was-checked] an ipfs:// address is read and its bytes are checked against the content address, a file of a folder is read too, a path the content lacks is a 404 answer, and a name whose record names that content is checked as well', async () => {
  await runPhase('orivon-fetch-ipfs-checked', async (check) => {
    const view = await open(granted)
    const text = await read(granted, view, `ipfs://${homeRoot}/a.txt`)
    check(`[app:orivon-fetch-says-when-content-was-checked] an ipfs:// address is read and the bytes were checked against it: checked is true, the url is written as asked (${JSON.stringify(text)})`, text.ok && text.status === 200 && text.checked === true && text.url === `ipfs://${homeRoot}/a.txt` && text.text === 'alpha text\n')
    const deep = await read(granted, view, `ipfs://${homeRoot}/deep/b.txt`)
    check(`a file of a folder of the content is read too (${JSON.stringify(deep)})`, deep.ok && deep.text === 'bravo text\n' && deep.checked === true)
    const missing = await read(granted, view, `ipfs://${homeRoot}/missing.txt`)
    check(`[app:orivon-fetch-says-when-content-was-checked] a path the found content does not hold is an answer, not a failure: 404, checked, no body (${JSON.stringify(missing)})`, missing.ok && missing.status === 404 && missing.checked === true && missing.hasBody === false)
    const named = await read(granted, view, `https://${HOME}/a.txt`)
    check(`a name whose record names that content is checked as well (${JSON.stringify(named)})`, named.ok && named.status === 200 && named.checked === true && named.text === 'alpha text\n')
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)

// Last on purpose: a node that sent a bad block is not asked again for a while, so any name read after this one would come from nowhere.
it('[app:orivon-fetch-says-when-content-was-checked] bytes that fail their check are never answered as a Response: they are unavailable with the kind of page a tab would show, and nothing is asked', async () => {
  await runPhase('orivon-fetch-unverifiable', async (check) => {
    const view = await open(granted)
    const flipped = await read(granted, view, `ipfs://${rig.gateway.roots['flipped']!}/index.html`)
    check(`bytes that fail their check are unavailable, with the kind of page the browser would show (${JSON.stringify(flipped)})`, !flipped.ok && flipped.code === 'unavailable' && typeof flipped.platformCode === 'string' && flipped.platformCode.length > 0)
    const flippedName = await read(granted, view, `https://${FLIPPED}/`)
    check(`and so are the bytes of a name's content (${JSON.stringify(flippedName)})`, !flippedName.ok && flippedName.code === 'unavailable' && flippedName.platformCode === flipped.platformCode)
    await delay(ABSENCE_SETTLE_MS)
    check('and no question is on screen', await questionGone(app))
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)

afterAll(async () => {
  expect(await noNativeDialogs(app).catch(() => [])).toEqual([])
  if (app !== undefined) await closeElectron(app)
  await granted?.close()
  await rig?.close()
})
