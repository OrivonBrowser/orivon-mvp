// A website whose record an installed third-party source loads. A site offers two data sources for Arweave records, each a page
// (test/apps/integrations/arw-like-source/): one says every site it loads is another's, the other answers truthfully, both from a
// store on loopback. The person installs both with Add to browser, after the browser has started each page with no network and put
// the module's tests to it, and a name whose only record is an `ar://` transaction loads from the source they order, in two launches
// on one profile.
//   - the install asks once for both, says how many tests passed, and writes nothing until the person answers;
//   - the source that lies about what it loaded is refused and named under "Tried first"; the other loads the site;
//   - a site of 150 files and one file of 80 MiB, read in 1 MiB chunks, loads whole and intact;
//   - every read of a site is filed under one key of its profile space, a key another site does not share and from which
//     neither the site's name nor its origin can be read.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-source.test.ts
import { createHash } from 'node:crypto'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { InstallRunResult } from '../../src/main/integrations/install-runner.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { startArwStore } from '../support/arw-store-fixture.js'
import type { StoredSite } from '../support/arw-store-fixture.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { arwSourceSiteFiles } from '../apps/integrations/arw-like-source/site.mjs'
import { seam } from './channel-support.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'

const SOURCE_SITE = 'arwsource.eth'
const SOURCE_ORIGIN = `https://${SOURCE_SITE}`
const LIAR = integrationPrincipal(SOURCE_ORIGIN, 'arw-liar') ?? ''
const SOURCE = integrationPrincipal(SOURCE_ORIGIN, 'arw-source') ?? ''
const BIG_SITE = 'arwbig.eth'
const SMALL_SITE = 'arwsmall.eth'
const BIG_ID = 'A'.repeat(43)
const SMALL_ID = 'B'.repeat(43)
const FILES = 150
const MIB = 1024 * 1024
const BIG_BYTES = 80 * MIB
const LOAD_TIMEOUT_MS = 240_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 2 * LOAD_TIMEOUT_MS + 600_000
const KEY = /^[A-Za-z0-9_-]{43}$/

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Bytes that are the same on every run and look like nothing, so a chunk read from the wrong offset or twice cannot match. */
function bigFile (): Uint8Array {
  const bytes = new Uint8Array(BIG_BYTES)
  let state = 0x9e3779b9
  for (let index = 0; index < bytes.length; index++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    bytes[index] = state >>> 24
  }
  return bytes
}

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

/** The page of a stored site: it reads its own files and sets its title to what it found. */
const appScript = (label: string, count: number, big: { readonly bytes: number, readonly digest: string } | undefined): string => `(async () => {
  try {
    let found = 0
    for (let first = 0; first < ${String(count)}; first += 10) {
      const texts = await Promise.all(Array.from({ length: Math.min(10, ${String(count)} - first) }, (_, offset) => fetch('/f' + (first + offset) + '.txt').then((response) => response.text())))
      texts.forEach((text, offset) => { if (text !== '${label} file ' + (first + offset)) throw new Error('file ' + (first + offset) + ' reads ' + text); found++ })
    }
    ${big === undefined
      ? `document.title = '${label}: ' + found + ' files'`
      : `const whole = await (await fetch('/big.bin')).arrayBuffer()
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', whole)), (byte) => byte.toString(16).padStart(2, '0')).join('')
    document.title = whole.byteLength === ${String(big.bytes)} && digest === '${big.digest}' ? '${label}: ' + found + ' files, big file intact' : '${label}: big file differs at ' + whole.byteLength`}
  } catch (error) { document.title = '${label}: failed ' + error }
})()`

function storedSite (label: string, count: number, big: Uint8Array | undefined): StoredSite {
  const digest = big === undefined ? undefined : createHash('sha256').update(big).digest('hex')
  return {
    '/index.html': enc(`<!doctype html><meta charset="utf-8"><title>${label}</title><body>${label}<script src="/app.js"></script></body>`),
    '/app.js': enc(appScript(label, count, big === undefined ? undefined : { bytes: big.length, digest: digest ?? '' })),
    ...Object.fromEntries(Array.from({ length: count }, (_, index) => [`/f${String(index)}.txt`, enc(`${label} file ${String(index)}`)])),
    ...(big === undefined ? {} : { '/big.bin': big })
  }
}

/** Adds what the site at `url` offers the way a person does: the install runs, asks, and is answered Add to browser in the panel. */
async function addFromSite (app: ElectronApplication, url: string): Promise<{ readonly asked: Awaited<ReturnType<typeof readQuestion>>, readonly hostsBeforeAnswer: number, readonly rowsBeforeAnswer: number, readonly result: InstallRunResult | undefined }> {
  await app.evaluate((_, address) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(address as string)
  }, url)
  const page = await waitQuestion(app, 90_000)
  await page.waitForSelector('.q:not(.arming)')
  const asked = await readQuestion(page)
  const hostsBeforeAnswer = (await seam<unknown[]>(app, 'hosts')).length
  const rowsBeforeAnswer = readInstalledEntries(profileOf(app)).filter((entry) => entry.id.startsWith(`${SOURCE_ORIGIN}#arw-`)).length
  await answerQuestion(app, 'Add to browser')
  const outcome = async (): Promise<InstallRunResult | undefined> =>
    await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrationInstall: { outcomes: unknown[] } }).__orivonDevIntegrationInstall.outcomes[0] as InstallRunResult | undefined)
  await waitFor(async () => (await outcome()) !== undefined, 60_000)
  return { asked, hostsBeforeAnswer, rowsBeforeAnswer, result: await outcome() }
}

/** The site info popover's text, where it says which source loaded the page and which were tried first. */
async function siteInfoText (app: ElectronApplication, chrome: Page): Promise<string> {
  const popupOf = (): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/'))
  await chrome.click('#web3-score-btn')
  if (!await waitFor(() => popupOf() !== undefined, 5_000)) throw new Error('the site info did not open')
  const popup = popupOf()!
  await waitFor(async () => (await popup.evaluate(() => document.body.innerText)).includes('Loaded from'), 8_000)
  const text = await popup.evaluate(() => document.body.innerText)
  await chrome.click('#web3-score-btn')
  await waitFor(() => popupOf() === undefined, 5_000)
  await chrome.waitForTimeout(400)
  return text
}

it('[app:eth-name-loads-from-installed-page-source] a name whose record is an Arweave transaction loads from the installed source the person orders, refuses the one that lies about what it loaded, and files every read under a key of its profile space', async () => {
  await runPhase('third-party-source', async (check) => {
    const big = bigFile()
    const store = await startArwStore({ [BIG_ID]: storedSite('big', FILES, big), [SMALL_ID]: storedSite('small', 3, undefined) })
    const storeAddress = `http://127.0.0.1:${String(store.port)}`
    const rig = await startRig({ v1: await withDeclaredTree(arwSourceSiteFiles({ store: storeAddress })) }, {})
    try {
      let app = await launchPhase(rig, { names: { [SOURCE_SITE]: 'v1' }, owners: ownedByPublisher(SOURCE_SITE) })
      await stubNativeDialogs(app)
      await devGrant(app, grantRequest(SOURCE_ORIGIN, manifestOf('app.orivon.integrations.arw', 'Arweave source site')))
      const { asked, hostsBeforeAnswer, rowsBeforeAnswer, result } = await addFromSite(app, `${SOURCE_ORIGIN}/`)
      check(`the test hosts were ended and nothing was written before the answer (${String(hostsBeforeAnswer)} hosts, ${String(rowsBeforeAnswer)} rows)`, hostsBeforeAnswer === 0 && rowsBeforeAnswer === 0)
      check(`the one question is for both sources (${asked.title})`, asked.title.startsWith('Add 2 integrations'))
      check(`it says that each passed its three tests before anyone was asked (${JSON.stringify(asked.facts)})`, asked.facts.includes('Checked: 6 tests passed'))
      if (result?.outcome !== 'installed') throw new Error(`the two sources were not installed: ${JSON.stringify(result)}`)
      check(`both sources are installed with Add to browser (${JSON.stringify(result.ids)})`, result.ids.length === 2)
      check('no host is left from the tests', (await seam<unknown[]>(app, 'hosts')).length === 0)
      check('and no native message box was opened', (await noNativeDialogs(app)).length === 0)
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      app = await launchPhase(rig, {
        names: { [SOURCE_SITE]: 'v1', [BIG_SITE]: { 'content.arw': `ar://${BIG_ID}` }, [SMALL_SITE]: { 'content.arw': `ar://${SMALL_ID}` } },
        owners: ownedByPublisher(SOURCE_SITE),
        reuse: profile
      })
      const started = [await seam<{ ok: boolean }>(app, 'start', LIAR), await seam<{ ok: boolean }>(app, 'start', SOURCE)]
      if (!started.every((one) => one.ok)) throw new Error(`a host did not start: ${JSON.stringify(started)}`)
      check(`both sources run as pages (${JSON.stringify(started)})`, true)

      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, BIG_SITE)
      const loaded = await waitForTab(chrome, { title: `big: ${String(FILES)} files, big file intact` }, LOAD_TIMEOUT_MS)
      check(`the site of ${String(FILES)} files and a file of 80 MiB loads whole and intact (${JSON.stringify(loaded.info)})`, loaded.ok)
      const bigReads = store.reads.filter((read) => read.id === BIG_ID)
      const bigFileReads = bigReads.filter((read) => read.path === '/big.bin')
      check(`the big file was read in chunks of at most 1 MiB that cover it (${String(bigFileReads.length)} reads)`,
        bigFileReads.length >= BIG_BYTES / MIB && bigFileReads.every((read) => read.length <= MIB) && Math.max(...bigFileReads.map((read) => read.offset + read.length)) >= BIG_BYTES)

      const info = await siteInfoText(app, chrome)
      check(`the site info names the source that loaded it (${info.slice(0, 400).replaceAll('\n', ' | ')})`, info.includes('Loaded from') && info.includes('Arweave example'))
      check('and the source that said it loaded another site\'s content is named as the one tried first, refused', /Tried first[\s\S]{0,300}Arweave liar/.test(info))

      await clickAddressBarRetrying(chrome, SMALL_SITE)
      const small = await waitForTab(chrome, { title: 'small: 3 files' }, LOAD_TIMEOUT_MS)
      check(`a second site loads from the same source (${JSON.stringify(small.info)})`, small.ok)

      const keysOf = (id: string): Set<string> => new Set(store.reads.filter((read) => read.id === id).map((read) => read.key))
      const bigKeys = keysOf(BIG_ID)
      const smallKeys = keysOf(SMALL_ID)
      check(`every read of a site is filed under one key (${[...bigKeys].join()} | ${[...smallKeys].join()})`, bigKeys.size === 1 && smallKeys.size === 1)
      const [bigKey = ''] = bigKeys
      const [smallKey = ''] = smallKeys
      check('and the two sites are filed under two keys', bigKey !== smallKey)
      const unsalted = (name: string): string => createHash('sha256').update(`https://${name}`).digest('base64url')
      check('which are opaque: salted for this profile, not the plain hash of either origin', KEY.test(bigKey) && KEY.test(smallKey) && bigKey !== unsalted(BIG_SITE) && smallKey !== unsalted(SMALL_SITE))
      check('and nothing else the store was sent names either site', store.reads.every((read) => ![read.path, read.host].some((text) => text.includes(BIG_SITE) || text.includes(SMALL_SITE))))
    } finally {
      await rig.close()
      await store.close()
    }
  })
}, TEST_TIMEOUT_MS)
