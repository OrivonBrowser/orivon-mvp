// `orivon.fetch`: a page that holds the `fetch` grant reads an address through the browser's own pipeline and gets a web `Response`, driven from a real
// page over the real IPC pipe in the real shell. The pages are loopback origins made apps by the developer-only registration, so the e2e build is required.
//   - Without the grant the call is `denied`, with no reason and no question; Deny keeps it so, Allow in the question the page raised gives it.
//   - A domain with no scheme is read where the person's Name resolution priority sends it: the built-in ENS resolver while it is first, the installed
//     resolver once it is moved above, and the first again once it is moved back, in the same run.
//   - An address on a scheme an installed integration serves is read through that integration (`fixproto://`), and one on `ipfs://` is read and checked:
//     `checked` is true only for bytes checked against the content address, a path the content lacks is a 404 answer, a flipped byte is `unavailable`
//     with no question, and a scheme no integration serves is `unavailable` with no question.
//   - The same address opened in a tab and read through `orivon.fetch` gives the same bytes and the same word on whether they were checked.
// The sites and the names are the fixture gateway's and the verifier's test seam, the installed integrations are the fixtures of
// test/apps/integrations/, and nothing leaves the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/capabilities/e2e-orivon-fetch.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { savedLoadOrder, setLoadRowMode } from '../support/load-order-support.js'
import { visit } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { installedOutcomes } from '../integrations/protocol-support.js'
import { startInstall } from '../integrations/install-seam-support.js'
import { readAddress, readTab, requestFetchGrant } from './orivon-fetch-support.js'
import type { Read } from './orivon-fetch-support.js'
import { SWARM_ROW } from '../support/load-order-support.js'

const TEST_TIMEOUT_MS = 900_000
const SETUP_TIMEOUT_MS = 300_000

const RESOLVER_SITE = 'fetchns-resolver.eth'
const PROTOCOL_SITE = 'fetchproto.eth'
const PRIORITY = 'fetch-priority.eth'
const HOME = 'fetch-home.eth'
const FLIPPED = 'fetch-flipped.eth'
const HELD = 'fetch-held.eth'
/** A Swarm reference nothing serves: the name's only record is on a source the person sets to Ask, so it is never asked. */
const SWARM_REFERENCE = 'ab'.repeat(32)
const RESOLVER_TITLE = 'Fetch names'
const RESOLVER_ROW = `https://${RESOLVER_SITE}#fixturens`
const ETH_HEADING = 'Names ending .eth'
const ENS = "Orivon's ENS resolver"
const ENGINE = 'Orivon'
const GRANT_MESSAGE = 'Read any public site or Web3 address through your browser'

const page = (title: string, body = title): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${body}</body>` })
const SITES = {
  home: { ...page('fetch home'), 'a.txt': 'alpha text\n', 'deep/b.txt': 'bravo text\n' },
  ens: page('Answered by ENS', 'ENS answered'),
  installed: page('Answered by the installed resolver', 'the installed resolver answered'),
  flipped: page('fetch flipped')
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

let rig: Rig
let app: ElectronApplication
let chrome: Page
let granted: AppServer
let homeRoot = ''

/** The content identifier the fixture gateway gives `files`: the same for the same files, so the resolver's table can name it before the rig that serves both exists. */
async function identifierOf (files: Record<string, string>): Promise<string> {
  const probe = await startFixtureGateway({ page: files }, {})
  try {
    return probe.roots['page']!
  } finally {
    await probe.close()
  }
}

/** The calling page of `server`, open in the tab in front. */
const open = async (server: AppServer): Promise<Page> => (findViewShowing(app, chrome, `${server.origin}/`) as Page | undefined) ?? await visit(app, chrome, `${server.origin}/`)

/** A read from the page of `server`, which must be open. */
const read = async (server: AppServer, view: Page, input: string, init: { method?: string, headers?: { range?: string } } | null = null, wantBody = true): Promise<Read> =>
  await pageCall(server, view, readAddress, input, init, wantBody)

/** Moves the row `id` to place `toIndex` among the rows of `.eth`, the way the Integrations page asks main to. */
const move = async (view: Page, id: string, toIndex: number): Promise<unknown> =>
  await view.evaluate(async ([row, index]) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'move', id: row, key: '.eth', toIndex: index }), [id, toIndex] as const)

/** Adds the site at `origin` as an integration, answering the install's one question, and waits for the `count`th install to end. */
async function install (origin: string, count: number): Promise<void> {
  await startInstall(app, origin)
  await waitQuestion(app, 90_000)
  await answerQuestion(app, 'Add to browser')
  expect(await waitFor(async () => (await installedOutcomes(app)).length === count, 90_000)).toBe(true)
}

beforeAll(async () => {
  const installedRoot = await identifierOf(SITES.installed)
  const resolver = await withDeclaredTree(fixturensResolverFiles({ title: RESOLVER_TITLE, namespaces: ['.fixturens', '.eth'], names: { [PRIORITY]: { ownerDefault: { type: 'ipfs', value: `ipfs://${installedRoot}` } } } }))
  const protocol = await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.fetch.example', protocolId: 'fix', protocolName: 'Fetch protocol' }))
  rig = await startRig({ resolver, protocol, ...SITES }, {})
  homeRoot = rig.gateway.roots['home']!
  expect(rig.gateway.roots['installed']).toBe(installedRoot)
  rig.gateway.tamper('flipped', 'index.html')
  app = await launchPhase(rig, {
    names: { [RESOLVER_SITE]: 'resolver', [PROTOCOL_SITE]: 'protocol', [PRIORITY]: 'ens', [HOME]: 'home', [FLIPPED]: 'flipped', [HELD]: { 'content.bzz': `bzz://${SWARM_REFERENCE}` } },
    owners: ownedByPublisher(RESOLVER_SITE, PROTOCOL_SITE),
    // ENS is the package that answers `.eth` by default and the resolver the fixture names stand in for, so it keeps its turn while the resolver this spec installs stands below it.
    env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_NAMES_IN_PLACE_OF: 'https://ens.orivon.eth#ens' }
  })
  await stubNativeDialogs(app)
  chrome = findChrome(app)
  // A page the person granted `fetch` at registration, the one every read below is made from but the first test's.
  granted = await startAppServer()
  await grantApp(app, granted.origin, appManifest('fetch-caller', { fetch: {} }), [{ capability: 'fetch', patterns: [] }])
}, SETUP_TIMEOUT_MS)

afterAll(async () => {
  expect(await noNativeDialogs(app).catch(() => [])).toEqual([])
  if (app !== undefined) await closeElectron(app)
  await granted?.close()
  await rig?.close()
})

it('[app:orivon-fetch-needs-the-fetch-grant] a page that declared fetch and was not granted it is refused denied with no reason and no question, reads once the person answers Allow, and stays refused, with no second question, after a Deny', async () => {
  await runPhase('orivon-fetch-grant', async (check) => {
    const manifest = appManifest('fetch-asker', { secrets: {}, fetch: {} })
    const target = (): string => `ipfs://${homeRoot}/a.txt`
    // ---- the person says Allow ----
    const allowed = await startAppServer()
    try {
      await grantApp(app, allowed.origin, manifest, [{ capability: 'secrets', patterns: [] }])
      const view = await open(allowed)
      const readsBefore = rig.gateway.requests.length
      const before = await read(allowed, view, target())
      check(`[app:orivon-fetch-needs-the-fetch-grant] a page that declared fetch and was not granted it is refused: denied, an OrivonError with no platformCode (${JSON.stringify(before)})`, !before.ok && before.code === 'denied' && before.name === 'OrivonError' && before.platformCode === null)
      await delay(ABSENCE_SETTLE_MS)
      check('and nothing was asked: no question is on screen', await questionGone(app))
      check(`and nothing was read: the gateway was asked for nothing (${String(rig.gateway.requests.length - readsBefore)} requests)`, rig.gateway.requests.length === readsBefore)

      const allowing = pageCall(allowed, view, requestFetchGrant)
      const question = await readQuestion(await waitQuestion(app))
      check(`the page's request opens a question that names what is given (${JSON.stringify([question.title, question.message, question.buttons])})`, question.message.includes(GRANT_MESSAGE) && question.buttons.includes('Allow') && question.buttons.includes('Deny'))
      await answerQuestion(app, 'Allow')
      check('Allow resolves true', await allowing === true)
      const afterAllow = await read(allowed, view, target())
      check(`[app:orivon-fetch-needs-the-fetch-grant] the read answers once the grant is given (${JSON.stringify(afterAllow)})`, afterAllow.ok && afterAllow.status === 200 && afterAllow.text === 'alpha text\n')
    } finally {
      await allowed.close()
    }

    // ---- the person says Deny ----
    const refused = await startAppServer()
    try {
      await grantApp(app, refused.origin, manifest, [{ capability: 'secrets', patterns: [] }])
      const view = await open(refused)
      const denying = pageCall(refused, view, requestFetchGrant)
      await waitQuestion(app)
      await answerQuestion(app, 'Deny')
      check('Deny resolves false', await denying === false)
      const afterDeny = await read(refused, view, target())
      check(`[app:orivon-fetch-needs-the-fetch-grant] the read stays refused after a Deny (${JSON.stringify(afterDeny)})`, !afterDeny.ok && afterDeny.code === 'denied' && afterDeny.platformCode === null)
      const again = await pageCall(refused, view, requestFetchGrant)
      await delay(ABSENCE_SETTLE_MS)
      check(`a Deny is remembered: asking again resolves false and opens no question (${JSON.stringify(again)})`, again === false && await questionGone(app))
    } finally {
      await refused.close()
    }
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)

it('[app:orivon-fetch-reads-a-name-by-the-persons-priority] a domain written with no scheme is read where the person\'s Name resolution priority sends it: Orivon\'s ENS resolver while it is first, an installed resolver once it is moved above, and ENS again once it is moved back, with no restart', async () => {
  await runPhase('orivon-fetch-priority', async (check) => {
    await install(`https://${RESOLVER_SITE}`, 1)
    const placed = (names: string[]): boolean => names.includes(ENS) && names.includes(ENGINE) && names.indexOf(RESOLVER_TITLE) > names.indexOf(ENS)
    check('the installed resolver stands below Orivon\'s own ENS resolver, where an install puts it', await waitFor(async () => placed(await namesUnder(await openIntegrations(app, chrome, '/type/name-resolution'), ETH_HEADING)), 30_000))

    const first = await read(granted, await open(granted), `https://${PRIORITY}/?order=default`)
    check(`ENS answers while it is first (${JSON.stringify(first)})`, first.ok && first.status === 200 && first.text?.includes('ENS answered') === true && first.checked === true && first.url?.startsWith(`https://${PRIORITY}/`) === true)

    const above = await move(await openIntegrations(app, chrome, '/type/name-resolution'), RESOLVER_ROW, 0)
    check(`main accepts a move above ENS (${JSON.stringify(above)})`, JSON.stringify(above) === JSON.stringify({ ok: true }))
    check('the page lists the installed resolver first', await waitFor(async () => (await namesUnder(await openIntegrations(app, chrome, '/type/name-resolution'), ETH_HEADING))[0] === RESOLVER_TITLE, 30_000))
    const second = await read(granted, await open(granted), PRIORITY)
    check(`a bare domain is read through the installed resolver once it is above ENS (${JSON.stringify(second)})`, second.ok && second.text?.includes('the installed resolver answered') === true && second.url === `https://${PRIORITY}/`)
    const third = await read(granted, await open(granted), `https://${PRIORITY}/?order=installed`)
    check(`and so is the same name written with https (${JSON.stringify(third)})`, third.ok && third.text?.includes('the installed resolver answered') === true)

    const back = await move(await openIntegrations(app, chrome, '/type/name-resolution'), RESOLVER_ROW, 1)
    check(`main accepts the move back below ENS (${JSON.stringify(back)})`, JSON.stringify(back) === JSON.stringify({ ok: true }))
    const fourth = await read(granted, await open(granted), `https://${PRIORITY}/?order=ens`)
    check(`ENS answers again once it is first (${JSON.stringify(fourth)})`, fourth.ok && fourth.text?.includes('ENS answered') === true)

    const search = await read(granted, await open(granted), 'what is the weather')
    check(`text the address bar would search for is invalid, and nothing is looked up (${JSON.stringify(search)})`, !search.ok && search.code === 'invalid' && search.platformCode === null)
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)

it('[app:orivon-fetch-reads-a-scheme-address] [app:orivon-fetch-says-when-content-was-checked] [app:orivon-fetch-unserved-scheme-is-unavailable-and-asks-nothing] an address on a scheme an installed integration serves is read through it, ipfs:// bytes are read and checked against their address, a flipped byte and a scheme no integration serves are unavailable with no question, and a path the content lacks is a 404 answer', async () => {
  await runPhase('orivon-fetch-schemes', async (check) => {
    // ---- a scheme no integration serves: unavailable, and nothing asked ----
    let view = await open(granted)
    const unserved = await read(granted, view, 'fixproto://hello/')
    check(`[app:orivon-fetch-unserved-scheme-is-unavailable-and-asks-nothing] a scheme no installed integration serves is unavailable, with no reason (${JSON.stringify(unserved)})`, !unserved.ok && unserved.code === 'unavailable' && unserved.platformCode === null)
    const never = await read(granted, view, 'nosuch://anywhere/')
    check(`[app:orivon-fetch-unserved-scheme-is-unavailable-and-asks-nothing] and so is one nobody knows (${JSON.stringify(never)})`, !never.ok && never.code === 'unavailable' && never.platformCode === null)
    await delay(ABSENCE_SETTLE_MS)
    check('[app:orivon-fetch-unserved-scheme-is-unavailable-and-asks-nothing] and no question is on screen', await questionGone(app))
    const kept = await read(granted, view, 'ftp://example.com/file')
    check(`a scheme the browser keeps is invalid: installing nothing would help (${JSON.stringify(kept)})`, !kept.ok && kept.code === 'invalid')

    // ---- an integration's own scheme ----
    await install(`https://${PROTOCOL_SITE}`, 2)
    view = await open(granted)
    const hello = await read(granted, view, 'fixproto://Hello/')
    check(`[app:orivon-fetch-reads-a-scheme-address] a scheme an installed integration serves is read through it, the address written as the integration writes it (${JSON.stringify(hello)})`, hello.ok && hello.status === 200 && hello.url === 'fixproto://hello/' && hello.text?.includes('Hello from fixproto.') === true && hello.type === 'default')
    check('[app:orivon-fetch-says-when-content-was-checked] an integration\'s own scheme is never checked against a content address: checked is false', hello.checked === false)
    const headers = await read(granted, view, 'fixproto://hello/headers')
    const h = headers.headers ?? {}
    check(`the headers the integration may carry arrive, and set-cookie and every x-orivon header are removed (${JSON.stringify(h)})`, headers.ok && h['content-language'] === 'it' && h['set-cookie'] === undefined && !Object.keys(h).some((name) => name.startsWith('x-orivon-')))
    const own404 = await read(granted, view, 'fixproto://hello/gone')
    check(`the integration's own 404 is answered as it sent it, body included, unchecked (${JSON.stringify(own404)})`, own404.ok && own404.status === 404 && own404.checked === false && own404.text?.includes('content\'s own not-found page') === true)
    const head = await read(granted, view, 'fixproto://hello/', { method: 'HEAD' })
    check(`a HEAD read answers the head with no body (${JSON.stringify(head)})`, head.ok && head.status === 200 && head.hasBody === false)

    // ---- ipfs://: read and checked ----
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

it('[app:orivon-fetch-held-content-asks-nothing] a name whose only source the person set to Ask is unavailable and asks nothing, where a tab stops at the offer of that source', async () => {
  await runPhase('orivon-fetch-held', async (check) => {
    const settings = await openIntegrations(app, chrome, '/loading')
    await setLoadRowMode(settings, SWARM_ROW, 'ask')
    check(`the Swarm row is saved as Ask (${await savedLoadOrder(app) ?? ''})`, await waitFor(async () => (await savedLoadOrder(app) ?? '').includes(`${SWARM_ROW}:ask`), 10_000))
    const view = await open(granted)
    const held = await read(granted, view, `https://${HELD}/`)
    check(`[app:orivon-fetch-held-content-asks-nothing] the name is unavailable, with the kind of page a tab shows for it and no sheet (${JSON.stringify(held)})`, !held.ok && held.code === 'unavailable' && held.platformCode === 'unavailable')
    await delay(ABSENCE_SETTLE_MS)
    check('[app:orivon-fetch-held-content-asks-nothing] and no question is on screen: fetch offers nothing to press', await questionGone(app))
    await clickAddressBarRetrying(chrome, `https://${HELD}/`)
    const offer = await waitForTab(chrome, { title: 'Cannot check this site right now' }, 60_000)
    const offered = (findViewShowing(app, chrome, `https://${HELD}/`) as Page | undefined)?.locator(`[id="load-through-${SWARM_ROW}"]`)
    check(`while a tab on the same name stops at the offer of that source, which only the person can press (${JSON.stringify(offer.info)}, ${String(await offered?.count())} offer button)`, offer.ok && await offered?.count() === 1)
    await setLoadRowMode(await openIntegrations(app, chrome, '/loading'), SWARM_ROW, 'on')
    check('the Swarm row is On again', await waitFor(async () => (await savedLoadOrder(app) ?? '').includes(`${SWARM_ROW}:on`), 10_000))
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)

it('[app:orivon-fetch-reads-what-a-tab-shows] an address read through orivon.fetch and the same address opened in a tab give the same bytes and the same word on whether they were checked', async () => {
  await runPhase('orivon-fetch-tab-equivalence', async (check) => {
    // Every read is made first: opening an address in the tab replaces the calling page.
    const addresses = [
      { label: 'a name', input: `https://${HOME}/a.txt`, typed: `https://${HOME}/a.txt`, shown: `https://${HOME}/a.txt` },
      { label: 'an ipfs:// address', input: `ipfs://${homeRoot}/a.txt`, typed: `ipfs://${homeRoot}/a.txt`, shown: homeRoot },
      { label: 'an integration\'s own scheme', input: 'fixproto://hello/page', typed: 'fixproto://hello/page', shown: 'https://hello.fixproto.orivon/page' }
    ]
    const view = await open(granted)
    const reads = new Map<string, Read>()
    for (const address of addresses) reads.set(address.label, await read(granted, view, address.input))
    for (const address of addresses) {
      const fetched = reads.get(address.label) as Read
      const shown = await readTab(app, chrome, address.typed, address.shown)
      check(`${address.label}: the tab shows the document (${JSON.stringify(shown)})`, shown !== undefined && shown.status === 200)
      if (shown === undefined) continue
      check(`[app:orivon-fetch-reads-what-a-tab-shows] ${address.label}: the same bytes, by their sha-256 (${JSON.stringify([fetched.sha256, shown.sha256])})`, fetched.ok && fetched.sha256 === shown.sha256 && fetched.bytes === shown.bytes)
      check(`[app:orivon-fetch-reads-what-a-tab-shows] ${address.label}: the same word on whether they were checked (fetch ${String(fetched.checked)}, tab loaded under ${String(shown.loadedUnder)})`, fetched.checked === (shown.loadedUnder === 'checked'))
    }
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
