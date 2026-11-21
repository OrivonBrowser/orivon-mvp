// A site's own integration that uses the person's account, from real pages in the real shell. The site of test/apps/integrations/onthefly-crypto/
// brings the support of its own coin (TOKEN_0_1@tokensite.eth) and lets the person run it for that site alone. The first time the support asks for the
// account the page is asked "Account (specific)": a red row that says what it learns, with the accounts to pick from. A Not now fails the call and the
// next one of the visit at once; an Allow on this site is kept, shown in site info under what the site brings, switched off there, and forgotten by
// Delete. A signature is confirmed on the sheet, and a request that only Orivon's own coins may make is refused without one. Another site is told nothing
// of the support, and a private window with no account allowed shows the notice in place of the question.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-on-the-fly-account.test.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { onTheFlyCryptoSiteFiles, ONTHEFLY_CRYPTO_CODE, ONTHEFLY_CRYPTO_PATH } from '../apps/integrations/onthefly-crypto/site.mjs'
import { onTheFlySiteFiles } from '../apps/integrations/onthefly-site/site.mjs'
import { testAccountSiteFiles } from '../apps/integrations/test-account/site.mjs'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, userDataOf } from '../support/web3site-data-support.js'
import { devGrant, grantRequest, manifestOf, openSettings } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, runsAsApp, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { pageValue, withDeclaredTree } from '../web3/first-visit-support.js'
import { seam } from './channel-support.js'
import { KEYS_ORIGIN, KEYS_SITE } from './third-party-account-support.js'
import { closeSiteInfo, openSiteInfo, waitMissingProviderSheet } from './use-support.js'

const SITE = 'tokensite.eth'
const ORIGIN = `https://${SITE}`
const URL_OF_SITE = `${ORIGIN}/`
const OTHER = 'https://othersite.eth'
const PRINCIPAL = integrationPrincipal(ORIGIN, 'support') ?? ''
const CODE = ONTHEFLY_CRYPTO_CODE
const OWN_ENTRY = 'Use the site\'s own TOKEN support'
const ETH_PATH = "m/44'/60'/0'/0/0"
/** A path the fixture Account serves, where a site's own coin may still ask for a public key. */
const NOSTR_PATH = "m/44'/1237'/0'/0/0"
/** How the site is named where the shell shows it: a name served from files shows as an ipfs address. */
const SHOWN = `ipfs://${SITE}`
const ASKED_TITLE = `${SHOWN} wants to use your account for its own coin`
/** The host of a site's own integration exits within this of the site's last page going away. */
const HOST_ENDS_MS = 8_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 900_000
const HEX_KEY = /^0[23][0-9a-f]{64}$/
const X_ONLY_KEY = /^[0-9a-f]{64}$/
const HEX_SIGNATURE = /^[0-9a-f]{128,144}$/

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface PageState { handles: Array<{ code: string, functions: string[] } | null> | null, result: { value?: string, error?: string } | null, error: string | null }

const liveOf = async (app: ElectronApplication): Promise<string[]> => await seam<string[]>(app, 'live')
const grantsFile = (dir: string): string => join(dir, 'integrations', 'account-specific.json')
const grantsOf = (dir: string): Array<{ principal: string, origin: string, account: { label: string }, duration?: string }> =>
  existsSync(grantsFile(dir)) ? (JSON.parse(readFileSync(grantsFile(dir), 'utf8')) as { grants?: Array<{ principal: string, origin: string, account: { label: string } }> }).grants ?? [] : []

async function openSite (app: ElectronApplication, chrome: Page, url: string, options: { firstVisit?: boolean } = {}): Promise<{ tabId: string }> {
  await clickAddressBarRetrying(chrome, url)
  if (options.firstVisit === true) {
    await waitQuestion(app, 60_000)
    await answerQuestion(app, 'Grant all')
  }
  const ready = await waitFor(async () => (options.firstVisit !== true || await runsAsApp(app, url)) && await pageValue(app, url, 'typeof window.__state === "object"') === true, 90_000)
  expect(ready, `${url} opens and runs as an app`).toBe(true)
  return { tabId: await activeTabId(chrome) }
}

async function post (app: ElectronApplication, url: string, message: Record<string, unknown>): Promise<void> {
  const ready = await waitFor(async () => await pageValue(app, url, 'typeof window.orivon === "object" && typeof window.__state === "object"') === true, 30_000)
  expect(ready, `the page at ${url} runs as an app`).toBe(true)
  await pageValue(app, url, `window.__state.handles = null; window.__state.result = null; window.__state.price = null; window.__state.error = null; window.postMessage(${JSON.stringify(message)}, '*'); 1`)
}

async function stateAt (app: ElectronApplication, url: string): Promise<PageState | undefined> {
  const text = await pageValue(app, url, 'JSON.stringify(window.__state)')
  return typeof text === 'string' ? JSON.parse(text) as PageState : undefined
}

async function settled (app: ElectronApplication, url: string, field: 'handles' | 'result', ms = 60_000): Promise<PageState | undefined> {
  let found: PageState | undefined
  await waitFor(async () => { found = await stateAt(app, url); return found !== undefined && (found[field] !== null || found.error !== null) }, ms)
  return found
}

const hasSettled = (state: PageState | undefined, field: 'handles' | 'result'): boolean => state !== undefined && (state[field] !== null || state.error !== null)

/**
 * The page's `orivon.use` for the token code, with the person's Allow on this site when `allow` is true. A page that was replaced after the message
 * was posted never asks and never answers, so a message the page does not settle is posted again.
 */
async function useCode (app: ElectronApplication, url: string, allow: boolean): Promise<PageState | undefined> {
  let asked = false
  for (let attempt = 0; attempt < 3 && !asked; attempt += 1) {
    await post(app, url, { op: 'use', codes: [CODE] })
    if (!allow) {
      const state = await settled(app, url, 'handles', 12_000)
      if (hasSettled(state, 'handles')) return state
      console.log(`[on-the-fly-account] no answer from ${url} after attempt ${String(attempt + 1)}: ${JSON.stringify(state)}`)
      continue
    }
    asked = await waitFor(async () => !(await questionGone(app)), 12_000)
    if (!asked) console.log(`[on-the-fly-account] no question for ${url} after attempt ${String(attempt + 1)}: ${JSON.stringify(await stateAt(app, url))}`)
  }
  expect(asked || !allow, `the page at ${url} asks to use the coin`).toBe(true)
  if (asked) {
    await waitQuestion(app, 30_000)
    await answerQuestion(app, 'Allow on this site')
  }
  return await settled(app, url, 'handles')
}

/** Closes whatever the person is asked, the way a Not now or a Reject does, so a step that failed leaves the next one a free panel. */
async function clearPanels (app: ElectronApplication): Promise<void> {
  try {
    if (!(await questionGone(app))) await (await waitQuestion(app, 2_000)).locator('.q .btn-row .btn').first().click()
    if (!(await confirmGone(app))) await pressReject(await waitConfirm(app, true, 3_000))
  } catch {
    // Nothing is left to close, or the panel went by itself.
  }
}

/** The rows of the registry a private window runs only when the person allowed them there: the standard that defines the coin, and an Account when one is installed. */
function allowInPrivate (profile: string, ...rows: readonly string[]): void {
  const file = join(profile, 'integrations', 'installed.json')
  const record = JSON.parse(readFileSync(file, 'utf8')) as { entries: Array<{ id: string, privateWindows?: boolean }> }
  for (const wanted of rows) {
    const row = record.entries.find((entry) => entry.id === wanted)
    expect(row, `${wanted} is installed in the profile`).toBeDefined()
    if (row !== undefined) row.privateWindows = true
  }
  writeFileSync(file, JSON.stringify(record))
}

const STANDARD_ROW = `${ORIGIN}#token-standard`
const KEYS_ROW = `${KEYS_ORIGIN}#keys`

const callCode = async (app: ElectronApplication, url: string, fn: string, args: readonly unknown[] = []): Promise<void> => { await post(app, url, { op: 'call', code: CODE, fn, args }) }

/** The "Account (specific)" question as the person reads it, and the text of its row. */
async function readAsk (app: ElectronApplication): Promise<{ said: Awaited<ReturnType<typeof readQuestion>>, row: string }> {
  const panel = await waitQuestion(app, 60_000)
  await panel.waitForSelector('.q:not(.arming)')
  const said = await readQuestion(panel)
  const row = (await panel.locator('.q .q-choice').first().innerText()).replace(/\s+/g, ' ')
  return { said, row }
}

it('[app:integration-on-the-fly-account] asks "Account (specific)" the first time a site\'s own integration wants the account, confirms each signature, refuses a coin of Orivon\'s own, and forgets with Delete', async () => {
  await runPhase('on-the-fly-account', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[on-the-fly-account] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({
        site: await withDeclaredTree(onTheFlyCryptoSiteFiles({ net: true })),
        other: await withDeclaredTree(onTheFlySiteFiles({ id: 'other.site.example', declare: [] }))
      }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'site', 'othersite.eth': 'other' } })
      const running = app
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      const userData = profileOf(app)
      const step = async (name: string, body: () => Promise<void>): Promise<void> => {
        try {
          await body()
        } catch (error) {
          check(`${name}: did not complete`, false, String(error).slice(0, 500))
          await clearPanels(running)
        }
      }
      const installed = await seam<{ outcome: string }>(running, 'install', URL_OF_SITE, ['token-standard'])
      check(`the standard that defines the coin is installed (${JSON.stringify(installed)})`, installed.outcome === 'installed')

      await step('2. the site\'s own support is offered and chosen', async () => {
        // 2. The site that brings the support: its sheet offers it, and choosing it gives the next call a handle.
        await openSite(running, chrome, URL_OF_SITE, { firstVisit: true })
        const first = await useCode(running, URL_OF_SITE, true)
        check(`the site is answered null at first (${JSON.stringify(first?.handles)})`, first?.handles?.[0] === null)
        const sheet = await readQuestion(await waitMissingProviderSheet(running))
        check(`its own support is offered first and selected (${JSON.stringify(sheet.options)})`, sheet.options[0] === OWN_ENTRY && sheet.picked === OWN_ENTRY)
        await answerQuestion(running, 'Continue')
        const held = await useCode(running, URL_OF_SITE, false)
        check(`the next call is given the handle of the coin (${JSON.stringify(held?.handles)})`, held?.handles?.[0]?.code === CODE && held.handles[0].functions.includes('ownKey'))

      })
      await step('3. the first use asks Account (specific) and Not now fails the call', async () => {
        // 3. The first use of the account asks, in red, what it learns, with the accounts to pick from. Not now fails the call and the next ones of the visit.
        await callCode(running, URL_OF_SITE, 'ownKey')
        const ask = await readAsk(running)
        check(`the question names the site and what it wants (${ask.said.title})`, ask.said.title === ASKED_TITLE)
        check(`its one row is "Account (specific)" at a high risk (${ask.row} / ${JSON.stringify(ask.said.risks)})`, ask.row.includes(`Use your account to sign for ${CODE}`) && ask.row.includes('Account (specific)') && /high/i.test(ask.said.risks[0] ?? ''))
        check('and says what it learns', ask.row.includes('What it learns: it can derive every address of the account you pick, so it can see all your balances and activity.'))
        check(`the granting buttons take two presses (${ask.said.doubleNote})`, ask.said.doubleNote.length > 0 && ask.said.buttons.join('|') === 'Not now|Only this time|Allow on this site')
        check(`the accounts to pick from are listed, the first selected (${JSON.stringify(ask.said.options)})`, ask.said.options.length >= 1 && ask.said.picked === ask.said.options[0])
        await answerQuestion(running, 'Not now')
        const declined = await settled(running, URL_OF_SITE, 'result')
        check(`Not now fails the call (${JSON.stringify(declined?.result)})`, declined?.result?.error === 'denied' || declined?.result?.value === 'error:denied')
        await callCode(running, URL_OF_SITE, 'ownKey')
        const again = await settled(running, URL_OF_SITE, 'result')
        check(`and the next call of the visit fails with no question (${JSON.stringify(again?.result)})`, (again?.result?.error === 'denied' || again?.result?.value === 'error:denied') && await questionGone(running))
        check('nothing is kept of the decline', grantsOf(userData).length === 0)

      })
      await step('4. a new visit asks again and Allow on this site is kept', async () => {
        // 4. A new visit asks again; Allow on this site is kept, and the key is the account's public key at the coin's own path.
        await openSite(running, chrome, `${OTHER}/`)
        check('the host exits with the last page', await waitFor(async () => (await liveOf(running)).length === 0, HOST_ENDS_MS))
        await openSite(running, chrome, URL_OF_SITE)
        const next = await useCode(running, URL_OF_SITE, false)
        check(`the next visit is given the handle at once (${JSON.stringify(next?.handles)})`, next?.handles?.[0]?.code === CODE && await questionGone(running))
        await callCode(running, URL_OF_SITE, 'ownKey')
        await readAsk(running)
        await answerQuestion(running, 'Allow on this site')
        const own = await settled(running, URL_OF_SITE, 'result')
        check(`the support is given the account's public key at the coin's own path (${JSON.stringify(own?.result)})`, HEX_KEY.test(own?.result?.value ?? ''))
        check('and the grant is kept under the integration\'s principal for the site', await waitFor(() => grantsOf(userData).some((grant) => grant.principal === PRINCIPAL && grant.origin === ORIGIN), 20_000), JSON.stringify(grantsOf(userData)))

      })
      await step('4b. another site cannot reach the support or the grant', async () => {
        // 4b. With the grant kept, another site is still told nothing of the support: no handle, a sheet with nothing of the site's own, and no Account (specific) question.
        await openSite(running, chrome, `${OTHER}/`)
        const other = await useCode(running, `${OTHER}/`, true)
        check(`another site is answered null (${JSON.stringify(other?.handles)})`, other?.handles?.[0] === null)
        const bare = await readQuestion(await waitMissingProviderSheet(running))
        check(`and its sheet offers nothing of the site's (${JSON.stringify(bare.options)})`, !bare.options.includes(OWN_ENTRY))
        await answerQuestion(running, 'Cancel')
        await waitFor(async () => await questionGone(running))
        check('and no Account (specific) question was put to the person', !bare.title.includes('its own coin'))
        await openSite(running, chrome, URL_OF_SITE)
        const back = await useCode(running, URL_OF_SITE, false)
        check(`the site's own next visit is given the handle at once (${JSON.stringify(back?.handles)})`, back?.handles?.[0]?.code === CODE && await questionGone(running))
      })
      await step('5. any path with the grant, and an official coin\'s request is refused', async () => {
        // 5. With the grant the support asks no more for a key, at any path; a request only Orivon's own coins may make is refused with no sheet.
        await callCode(running, URL_OF_SITE, 'keyAt', [ETH_PATH])
        const anyPath = await settled(running, URL_OF_SITE, 'result')
        check(`it derives a key at any path, with no question (${JSON.stringify(anyPath?.result)})`, HEX_KEY.test(anyPath?.result?.value ?? '') && await questionGone(running))
        await callCode(running, URL_OF_SITE, 'signAs', ['eth-transaction', ONTHEFLY_CRYPTO_PATH])
        const official = await settled(running, URL_OF_SITE, 'result')
        check(`an Ethereum transaction is refused with no sheet (${JSON.stringify(official?.result)})`, official?.result?.value === 'error:denied' && await confirmGone(running))
        await callCode(running, URL_OF_SITE, 'signAs', ['digest-ecdsa', ETH_PATH])
        const officialPath = await settled(running, URL_OF_SITE, 'result')
        check(`a digest at the path of an Ethereum account is refused with no sheet (${JSON.stringify(officialPath?.result)})`, officialPath?.result?.value === 'error:denied' && await confirmGone(running))

      })
      await step('5b. the person\'s switch on the Account\'s standard stops the support, and puts it back', async () => {
        // 5b. The Account's door answers outside the broker's code grants, so the person's switch on the Account's standard (Settings > Integrations > Standards) is read at the door itself:
        // while it is off the support is given no account, and no question or sheet is put for it; the grant it holds is kept and serves again when the switch is on.
        const switchAccount = async (state: 'on' | 'off'): Promise<void> => {
          const done = await running.evaluate((_electron, request) => {
            const hook = (globalThis as unknown as { __orivonDevIntegrations?: { switchOff: (id: string, key: string) => boolean, switchOn: (id: string, key: string) => boolean } }).__orivonDevIntegrations
            return request.state === 'off' ? hook?.switchOff('builtin:std-ACCOUNT_0_1', 'standard') : hook?.switchOn('builtin:std-ACCOUNT_0_1', 'standard')
          }, { state })
          check(`the Account's standard is switched ${state}`, done === true)
        }
        await switchAccount('off')
        await callCode(running, URL_OF_SITE, 'ownKey')
        const stopped = await settled(running, URL_OF_SITE, 'result')
        check(`the support gets no key while the Account is off (${JSON.stringify(stopped?.result)})`, stopped?.result?.value?.startsWith('error:') === true && !HEX_KEY.test(stopped.result.value) && await questionGone(running) && await confirmGone(running))
        check('and the grant is kept', grantsOf(userData).some((grant) => grant.principal === PRINCIPAL && grant.origin === ORIGIN))
        await switchAccount('on')
        await callCode(running, URL_OF_SITE, 'ownKey')
        const served = await settled(running, URL_OF_SITE, 'result')
        check(`switched on again, the same grant gives the key with no question (${JSON.stringify(served?.result)})`, HEX_KEY.test(served?.result?.value ?? '') && await questionGone(running))

      })
      await step('6. a signature comes to the person on a severe sheet', async () => {
        // 6. A signature comes to the person first: the sheet cannot read the coin, rates it severe, and shows the bytes. Reject fails the call; Confirm signs.
        await callCode(running, URL_OF_SITE, 'sign')
        const sheetPage = await waitConfirm(running)
        const read = await readConfirm(sheetPage)
        check(`the sheet says it cannot read what is asked (${read.headline})`, read.headline === 'Orivon cannot read what this asks you to sign')
        check(`it is rated severe and shows the bytes (${read.risk} / ${JSON.stringify([...read.shellRows, ...read.payloadRows])})`, /severe/i.test(read.risk) && [...read.shellRows, ...read.payloadRows].some((row) => row.includes('0707070707')))
        await pressReject(sheetPage)
        const rejected = await settled(running, URL_OF_SITE, 'result')
        check(`Reject fails the call (${JSON.stringify(rejected?.result)})`, rejected?.result?.value === 'error:denied')
        await callCode(running, URL_OF_SITE, 'sign')
        await pressConfirm(await waitConfirm(running))
        const signed = await settled(running, URL_OF_SITE, 'result')
        check(`Confirm signs, and the signature is the account's (${JSON.stringify(signed?.result)})`, HEX_SIGNATURE.test(signed?.result?.value ?? ''))
        check('the sheet is gone', await waitFor(async () => await confirmGone(running), 10_000))

      })
      await step('7. site info names the support with a switch', async () => {
        // 7. Site info names the support among what the site brings, with the account it may use and a switch; switching it off asks again at the next use.
        const popup = await openSiteInfo(running, chrome)
        await popup.click('#uses-summary')
        await popup.waitForSelector('#brings-list')
        const row = popup.locator('#brings-list .brings-row:has(.brings-account)')
        const words = (await row.innerText()).replace(/\s+/g, ' ')
        check(`the row names the support, its code, that it runs only on this site and the account it uses (${words})`, words.includes('TOKEN support') && words.includes(CODE) && words.includes('runs only on this site') && /uses .+/.test(words))
        await row.locator('.switch').click()
        check('the grant is taken back by the switch', await waitFor(() => grantsOf(userData).length === 0, 20_000), JSON.stringify(grantsOf(userData)))
        await closeSiteInfo(running, popup)
        await callCode(running, URL_OF_SITE, 'ownKey')
        await readAsk(running)
        await answerQuestion(running, 'Only this time')
        const once = await settled(running, URL_OF_SITE, 'result')
        check(`after the switch the next use asks again, and Only this time answers it (${JSON.stringify(once?.result)})`, HEX_KEY.test(once?.result?.value ?? ''))
        check('and keeps nothing on disk', grantsOf(userData).length === 0)
        await callCode(running, URL_OF_SITE, 'ownKey')
        const held2 = await settled(running, URL_OF_SITE, 'result')
        check('a grant given for this time holds through the visit with no question', HEX_KEY.test(held2?.result?.value ?? '') && await questionGone(running))

      })
      await step('8. this time ends with the last page and Delete forgets the grant', async () => {
        // 8. A grant given for this time ends with the site's last page; Allow on this site is kept, and Delete forgets it with the site's data.
        await openSite(running, chrome, `${OTHER}/`)
        check('the host exits with the last page again', await waitFor(async () => (await liveOf(running)).length === 0, HOST_ENDS_MS))
        await openSite(running, chrome, URL_OF_SITE)
        await useCode(running, URL_OF_SITE, false)
        await callCode(running, URL_OF_SITE, 'ownKey')
        await readAsk(running)
        check('the next visit asks again', true)
        await answerQuestion(running, 'Allow on this site')
        const kept = await settled(running, URL_OF_SITE, 'result')
        check(`Allow on this site answers and is kept (${JSON.stringify(kept?.result)})`, HEX_KEY.test(kept?.result?.value ?? '') && await waitFor(() => grantsOf(userData).some((grant) => grant.principal === PRINCIPAL), 20_000))
        await openSite(running, chrome, `${OTHER}/`)
        const apps = await openSettings(running, chrome, '/apps')
        const reply = await apps.evaluate(async (origin) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('web3siteData', { type: 'delete', origin }), ORIGIN)
        check(`Delete goes through, with nothing left undone (${JSON.stringify(reply)})`, (reply as { ok?: boolean }).ok === true)
        check('and the grant is forgotten with it', await waitFor(() => grantsOf(userData).length === 0, 20_000), JSON.stringify(grantsOf(userData)))
      })
      check('the shell opened no native message box', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:integration-on-the-fly-account-private] shows the notice in place of the question in a private window with no account allowed, fails the call when it is closed, and writes nothing', async () => {
  await runPhase('on-the-fly-account-private', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[on-the-fly-account-private] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ site: await withDeclaredTree(onTheFlyCryptoSiteFiles({ net: true })) }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'site' } })
      await stubNativeDialogs(app)
      const installed = await seam<{ outcome: string }>(app, 'install', URL_OF_SITE, ['token-standard'])
      if (installed.outcome !== 'installed') throw new Error(`the standard was not installed: ${JSON.stringify(installed)}`)
      const kept = profileOf(app)
      await closeElectron(app, { keepProfile: true })
      allowInPrivate(kept, STANDARD_ROW)

      app = await launchPhase(rig, { names: { [SITE]: 'site' }, reuse: kept, args: ['--orivon-private'] })
      const running = app
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      const privateData = await userDataOf(app)
      await openSite(running, chrome, URL_OF_SITE, { firstVisit: true })
      const first = await useCode(running, URL_OF_SITE, true)
      check(`the site is answered null at first (${JSON.stringify(first?.handles)})`, first?.handles?.[0] === null)
      const sheet = await readQuestion(await waitMissingProviderSheet(running))
      check(`its own support is offered and selected (${JSON.stringify(sheet.options)})`, sheet.options[0] === OWN_ENTRY && sheet.picked === OWN_ENTRY)
      await answerQuestion(running, 'Continue')
      const held = await useCode(running, URL_OF_SITE, false)
      check(`and the next call is given the handle, as in a normal window (${JSON.stringify(held?.handles)})`, held?.handles?.[0]?.code === CODE)

      await callCode(running, URL_OF_SITE, 'ownKey')
      const panel = await waitQuestion(running, 60_000)
      const notice = await readQuestion(panel)
      check(`the notice is shown where the question would be, and says the wallet is not available in a private window (${notice.title} / ${notice.message})`,
        notice.message === 'The Orivon wallet is not available in a private window.' && notice.buttons.join() === 'Close')
      const early = await stateAt(running, URL_OF_SITE)
      check('the call waits for the person to close it', early?.result === null)
      await answerQuestion(running, 'Close')
      const failed = await settled(running, URL_OF_SITE, 'result')
      check(`once it is closed the call fails as a Not now does (${JSON.stringify(failed?.result)})`, failed?.result?.value === 'error:denied')
      await callCode(running, URL_OF_SITE, 'ownKey')
      const repeat = await settled(running, URL_OF_SITE, 'result')
      check(`and the next call of the visit fails with no notice (${JSON.stringify(repeat?.result)})`, repeat?.result?.value === 'error:denied' && await questionGone(running))
      check('nothing is written of any grant', grantsOf(privateData).length === 0 && grantsOf(kept).length === 0)
      check('the shell opened no native message box', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:integration-on-the-fly-account-private-allowed] asks in a private window where an account is allowed, keeps the grant in memory, and asks again in the next private session', async () => {
  await runPhase('on-the-fly-account-private-allowed', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[on-the-fly-account-private-allowed] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      const started = await startRig({ site: await withDeclaredTree(onTheFlyCryptoSiteFiles({ net: true })), keys: await withDeclaredTree(testAccountSiteFiles()) }, {})
      rig = started
      // The built-in Account makes nothing in a private window, so the account that answers there is an installed one, allowed there.
      const launch = async (options: { reuse?: string, args?: string[] }): Promise<ElectronApplication> => {
        const launched = await launchPhase(started, { names: { [SITE]: 'site', [KEYS_SITE]: 'keys' }, env: { ORIVON_DEV_ORIGINS: '1' }, ...options })
        try {
          await devGrant(launched, grantRequest(KEYS_ORIGIN, manifestOf('app.orivon.integrations.accounts.keys', 'Accounts keys')))
        } catch (error) {
          await closeElectron(launched)
          throw error
        }
        await stubNativeDialogs(launched)
        return launched
      }
      app = await launch({})
      for (const [origin, ids] of [[KEYS_ORIGIN, ['keys']], [ORIGIN, ['token-standard']]] as const) {
        const installed = await seam<{ outcome: string }>(app, 'install', `${origin}/`, [...ids])
        if (installed.outcome !== 'installed') throw new Error(`${origin} was not installed: ${JSON.stringify(installed)}`)
      }
      const kept = profileOf(app)
      await closeElectron(app, { keepProfile: true })
      allowInPrivate(kept, STANDARD_ROW, KEYS_ROW)

      for (const session of [1, 2]) {
        app = await launch({ reuse: kept, args: ['--orivon-private'] })
        const running = app
        const chrome = findChrome(app)
        const privateData = await userDataOf(app)
        await openSite(running, chrome, URL_OF_SITE, { firstVisit: true })
        let held = await useCode(running, URL_OF_SITE, true)
        if (held?.handles?.[0] === null) {
          await readQuestion(await waitMissingProviderSheet(running))
          await answerQuestion(running, 'Continue')
          held = await useCode(running, URL_OF_SITE, false)
        }
        check(`private session ${String(session)}: the site is given the handle of the coin (${JSON.stringify(held?.handles)})`, held?.handles?.[0]?.code === CODE)
        await callCode(running, URL_OF_SITE, 'schnorrKeyAt', [NOSTR_PATH])
        if (!(await waitFor(async () => !(await questionGone(running)), 60_000))) {
          console.log(`[on-the-fly-account-private-allowed] no question: page ${JSON.stringify(await stateAt(running, URL_OF_SITE))}, hosts ${JSON.stringify(await liveOf(running))}`)
        }
        const ask = await readAsk(running)
        check(`private session ${String(session)}: an account is allowed here, so the question is asked (${ask.said.title})`, ask.said.title === ASKED_TITLE && ask.said.options.length >= 1)
        await answerQuestion(running, 'Allow on this site')
        const answered = await settled(running, URL_OF_SITE, 'result')
        check(`private session ${String(session)}: the grant answers the call (${JSON.stringify(answered?.result)})`, X_ONLY_KEY.test(answered?.result?.value ?? ''))
        await callCode(running, URL_OF_SITE, 'schnorrKeyAt', ["m/44'/1237'/1'/0/0"])
        const again = await settled(running, URL_OF_SITE, 'result')
        check(`private session ${String(session)}: and the next call asks nothing`, X_ONLY_KEY.test(again?.result?.value ?? '') && await questionGone(running))
        check(`private session ${String(session)}: nothing is written of the grant`, grantsOf(privateData).length === 0 && grantsOf(kept).length === 0)
        check(`private session ${String(session)}: the shell opened no native message box`, (await noNativeDialogs(running)).length === 0)
        if (session === 1) await closeElectron(running, { keepProfile: true })
        else await closeElectron(running)
        app = undefined
      }
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
