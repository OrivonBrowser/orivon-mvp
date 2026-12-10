// What a protocol integration may rely on the browser for when its names point at content that can move, visited before, in the real shell: each mount is made for the space the request came from (the top-level page
// it came from, handed to the integration as `partition`), so the integration can keep and follow an update for each space and a page of another site that frames the name starts from nothing; the mount's `version`
// is the page's entity tag; once a read of the mount says `newer`, only the next page load the person starts mounts again, the page being read never changing under its reader; and an integration's refusal of a mount is shown as
// the site's error page with the integration's own words, and the person's try after the failure window mounts again. What the integration does with a space is its own: the fixture protocol's page (a `pointer`, with the source
// `pointer-source.mjs`) keeps the update it last followed in each space and opens a visited name from it, read back and checked again, while its source answers nothing; it takes no update below the newest its space followed, so a source
// that holds only older updates leaves the name on the page it was followed to; and it deletes a copy that fails its check and refuses the mount. The browser keeps no floor and re-checks no copy for an integration, so those legs are the
// fixture's, and they show that the browser takes what the integration answers. The Swarm package's own spec proves a feed's floor and check as its reader keeps them.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-pointer-kept.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { FIXTURE_SCHEME, fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { connectCapabilities } from '../apps/integrations/site-files.mjs'
import { startPointerSource } from '../apps/integrations/fixture-protocol/pointer-source.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { activeTabInfo, evaluateRetrying, findChrome, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { inProtocolPage } from './protocol-load-support.js'
import { outcome, startInstall } from './install-seam-support.js'
import { NAME_A, ORIGIN_A, SITE_A } from './protocol-support.js'
import { shownPage } from './protocol-serving-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 20 + APP_CLOSE_RACE_MS * 4 + 360_000
const NAME = 'kept'
const ADDRESS = `${FIXTURE_SCHEME}://${NAME}/`
const HOST = `https://${NAME}.${FIXTURE_SCHEME}.orivon/`
const EMBEDDER = 'embedder.eth'
/** A page of another site, which frames the name: the frame's mount is made in the space of the page that holds it, not in the space of a visit to the name itself. */
const EMBEDDER_PAGE = `<!doctype html><meta charset="utf-8"><title>embedder</title><iframe src="${HOST}"></iframe>`

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`
/** The files of the update a source holds under `version`: a page and a file the page asks for. */
const files = (version: string): Record<string, string> => ({ 'index.html': page(`pointer update ${version}`), 'data.txt': `data ${version}` })

interface KeptRow { readonly partition: string, readonly name: string, readonly index: number, readonly root: string }

/** What the protocol's page has kept, by space, read from its own storage. */
const keptRows = async (app: ElectronApplication): Promise<KeptRow[]> => await inProtocolPage<KeptRow[]>(app, 'window.POINTER.kept()')

it('[app:protocol-mount-is-per-space-and-a-newer-update-waits-for-the-next-load] mounts a name that points at moving content for the space of the page that asked, tags a page with the mount\'s version, shows a newer update from the next page load only, and shows the integration\'s refusal as the site\'s error page', async () => {
  await runPhase('protocol-pointer-kept', async (check) => {
    const source = await startPointerSource()
    const rig = await startRig({
      a: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A, pointer: { source: source.url }, capabilities: connectCapabilities(source.url) })),
      embedder: EMBEDDER_PAGE
    }, {})
    const launch = async (reuse?: string): Promise<{ app: ElectronApplication, chrome: Page }> => {
      const app = await launchPhase(rig, { names: { [SITE_A]: 'a', [EMBEDDER]: 'embedder' }, owners: ownedByPublisher(SITE_A), ...(reuse === undefined ? {} : { reuse }) })
      return { app, chrome: findChrome(app) as Page }
    }
    /** What a file the open page asks for now comes to: its text and the entity tag the browser holds it by. */
    const dataOf = async (app: ElectronApplication, chrome: Page): Promise<{ text: string, etag: string | null } | undefined> => {
      const view = findViewShowing(app, chrome, HOST)
      return view === undefined ? undefined : await evaluateRetrying(view as Page, async () => { const answer = await fetch('/data.txt', { cache: 'no-store' }); return { text: await answer.text(), etag: answer.headers.get('etag') } })
    }
    const visit = async (chrome: Page, title: string, timeoutMs = 60_000): ReturnType<typeof waitForTab> => {
      await clickAddressBarRetrying(chrome, ADDRESS)
      return await waitForTab(chrome, { address: ADDRESS, title }, timeoutMs)
    }
    const keptIndex = async (app: ElectronApplication): Promise<number | undefined> => (await keptRows(app)).find((row) => row.name === NAME)?.index
    let profile = ''
    let space: string | undefined
    let app: ElectronApplication | undefined
    try {
      // A first visit, to a source that holds the first update only: the protocol is added, and the fixture's page follows the name to its only update in the space the browser made the mount for.
      source.setUpdates(NAME, [files('one')])
      {
        const started = await launch()
        app = started.app
        await stubNativeDialogs(app)
        await startInstall(app, ORIGIN_A)
        await waitQuestion(app, 90_000)
        await answerQuestion(app, 'Add to browser')
        const added = await outcome(app, 1)
        check(`the protocol is added (${added.outcome})`, added.outcome === 'installed')
        const visited = await visit(started.chrome, 'pointer update one')
        check(`a first visit follows the name to its only update (${JSON.stringify(visited.info)})`, visited.ok)
        profile = profileOf(app)
        const rows = await keptRows(app)
        space = rows[0]?.partition
        check(`the fixture's page kept the update for the space the browser made the mount for, with the content name it checks it against (${JSON.stringify(rows)})`, rows.length === 1 && rows[0]?.name === NAME && rows[0].index === 0 && rows[0].partition !== '' && /^[0-9a-f]{64}$/.test(rows[0].root))
        expect(visited.ok).toBe(true)
        expect(rows.length).toBe(1)
        await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
        app = undefined
      }

      // The same profile, a source that holds both updates but answers nothing until released: the fixture opens the visited name from what it kept, and the newer update waits for the next page load.
      source.setUpdates(NAME, [files('one'), files('two')])
      source.hold()
      source.forget()
      {
        const started = await launch(profile)
        app = started.app
        const chrome = started.chrome
        const reopened = await visit(chrome, 'pointer update one')
        check(`the fixture opens a visited name from the update it kept while its source has answered nothing (${String(source.answered())} answered; ${JSON.stringify(reopened.info)})`, reopened.ok && source.answered() === 0)
        check(`the browser made the mount for the same space as before (${String(space)})`, space !== undefined && space === (await keptRows(app!))[0]?.partition)

        // The fixture's look for a newer update is held with the rest of the source's answers: it asks, and waits.
        const asked = await waitFor(() => source.requests.some((path) => path.startsWith('/pointer/')))
        check('the fixture\'s look for a newer update asks the source in the background', asked)
        source.release()
        const kept = await waitFor(async () => await keptIndex(app!) === 1, 30_000)
        check('the fixture found the newer update and kept it for the space', kept)
        // A file the page asks for after the look came to its end is the read that tells the browser a newer update is held: it has not been read before, so it is asked of the integration.
        const dataDuring = await dataOf(app!, chrome)
        const stillOne = (await activeTabInfo(chrome)).title === 'pointer update one' && dataDuring?.text === 'data one'
        check(`the page being read still shows the update it opened with, and a file it asks for now comes from it (${JSON.stringify(dataDuring)})`, stillOne)
        // Another file read of the page being read, after a read has told the browser a newer update is held, is still the version it opened with: only a page load the person starts mounts again.
        const dataAgain = await dataOf(app!, chrome)
        check(`and a second read of it is still that version, with the entity tag that names it (${JSON.stringify(dataAgain)})`, dataAgain?.text === 'data one' && dataAgain.etag !== null && dataAgain.etag.includes('update-0'))

        const next = await visit(chrome, 'pointer update two')
        const dataAfter = await dataOf(app!, chrome)
        check(`the next page load shows the newer update, files included (${JSON.stringify(next.info)}, ${JSON.stringify(dataAfter)})`, next.ok && dataAfter?.text === 'data two')
        check(`a file of the newer update is not taken for the one the older update gave: the entity tag names the version (${String(dataDuring?.etag)} then ${String(dataAfter?.etag)})`, dataDuring?.etag !== undefined && dataDuring.etag !== null && dataAfter?.etag !== undefined && dataAfter.etag !== null && dataDuring.etag !== dataAfter.etag && dataDuring.etag.includes('update-0') && dataAfter.etag.includes('update-1'))
        expect(dataAfter?.text).toBe('data two')
        expect(dataAgain?.text).toBe('data one')
        expect(reopened.ok && source.answered() > 0 && asked && kept && stillOne && next.ok).toBe(true)
        await closeElectronApp(app!, APP_CLOSE_RACE_MS, { keepProfile: true })
        app = undefined
      }

      // The same profile once more, now a source that holds the first update only: the name was followed to the second, so what this source can give is older than the name has been, and the fixture's floor keeps the page it was followed to.
      source.setUpdates(NAME, [files('one')])
      source.release()
      source.forget()
      {
        const started = await launch(profile)
        app = started.app
        const kept = await visit(started.chrome, 'pointer update two')
        const asked = await waitFor(() => source.requests.some((path) => path.startsWith('/pointer/')), 20_000)
        const answered = await waitFor(() => source.answered() >= 1, 20_000)
        const older = await waitForTab(started.chrome, { title: 'pointer update one' }, 1_000)
        const data = await dataOf(app, started.chrome)
        const index = await keptIndex(app)
        check(`the fixture's floor: a source that holds only older updates leaves the name on the update it was followed to (${JSON.stringify(await activeTabInfo(started.chrome))}, ${JSON.stringify(data)}, kept ${String(index)})`, kept.ok && !older.ok && data?.text === 'data two' && index === 1)
        check('the source was asked for the newest update and answered, so the fixture refused the older update and did not fail to look for one', asked && answered)
        expect(kept.ok && !older.ok && asked && answered).toBe(true)
        expect(data?.text).toBe('data two')

        // Another site's page that frames the name is another space, which the browser makes its own mount for: the fixture has kept nothing there, so it follows the newest update the source gives, which is older than the one the first space was followed to, and leaves the first space's copy alone.
        await clickAddressBarRetrying(started.chrome, EMBEDDER)
        const second = await waitFor(async () => (await keptRows(app!)).length === 2, 60_000)
        const rows = await keptRows(app)
        const first = rows.find((row) => row.partition === space)
        const other = rows.find((row) => row.partition !== space)
        check(`the browser made the mount of a page of another site that frames the name for a space of its own, where the fixture followed the newest update the source gives and left the first space's alone (${JSON.stringify(rows)})`, second && first?.index === 1 && other?.index === 0 && other.name === NAME)
        expect(second && first?.index === 1 && other?.index === 0).toBe(true)

        // A copy that fails its check: the fixture deletes it and refuses the mount, since the name may not go back to the older update the source holds, until the source gives an update at least as new. The browser shows the refusal as the site's error page with the fixture's words.
        await inProtocolPage(app, `window.POINTER.spoil(${JSON.stringify(space)}, ${JSON.stringify(NAME)})`)
        await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
        app = undefined
      }
      source.setUpdates(NAME, [files('one')])
      source.forget()
      {
        const started = await launch(profile)
        app = started.app
        await clickAddressBarRetrying(started.chrome, ADDRESS)
        const refusal = await shownPage(app, started.chrome, HOST)
        const info = await activeTabInfo(started.chrome)
        check(`the fixture refuses the copy that fails its check and does not take the older update the source holds in its place, and the browser shows its refusal as the site's error page with its words (${JSON.stringify([info.title, refusal?.says])})`, refusal?.title === 'Cannot check this site right now' && refusal.says?.includes('older than the one this space followed') === true && info.address === ADDRESS)
        expect(refusal?.title).toBe('Cannot check this site right now')
        // The failure of a mount is remembered for a few seconds, so the address is typed again until the page comes.
        source.setUpdates(NAME, [files('one'), files('two')])
        let recovered = undefined as Awaited<ReturnType<typeof waitForTab>> | undefined
        await waitFor(async () => { recovered = await visit(started.chrome, 'pointer update two', 12_000); return recovered.ok }, 90_000)
        check(`the person's try after the failure window mounts again, and the name opens from the update the source gives, which is as new as the one followed (${JSON.stringify(recovered?.info)})`, recovered?.ok === true)
        expect(recovered?.ok).toBe(true)
        await closeElectronApp(app)
        app = undefined
      }
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
      await source.close()
    }
  })
}, TEST_TIMEOUT_MS)
