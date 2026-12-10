// A name of a scheme a protocol integration serves that points at content which can move, visited before, opens in the real shell from the update the person's space last followed it to, read back from
// the integration page's own storage and checked again, while the source it reads answers nothing; a newer update that the integration then finds in the background (a read of the mount says `newer`) is
// used only from the next page load the person starts, the page being read never changing under its reader; and a name is never read as older than the newest update its space followed it to, so a
// source that holds only older updates leaves the name on the page it was followed to, and a copy that fails its check is never shown. The protocol is the fixture protocol with a `pointer` and the source is
// `pointer-source.mjs`; the Swarm package's own spec proves the same promise for its feeds.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-pointer-kept.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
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
const ADDRESS = `fixproto://${NAME}/`
const HOST = `https://${NAME}.fixproto.orivon/`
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

it('[app:protocol-followed-update-opens-from-the-kept-copy] a name that points at moving content opens from the update its space followed with its source answering nothing, shows a newer update from the next page load only, and is never read older than it was followed to', async () => {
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
      // A first visit, to a source that holds the first update only: the protocol is added, and the name follows to its only update.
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
        check(`the update is kept for the space the visit was made in, checked against the content name it carries (${JSON.stringify(rows)})`, rows.length === 1 && rows[0]?.name === NAME && rows[0].index === 0 && rows[0].partition !== '' && /^[0-9a-f]{64}$/.test(rows[0].root))
        expect(visited.ok).toBe(true)
        expect(rows.length).toBe(1)
        await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
        app = undefined
      }

      // The same profile, a source that holds both updates but answers nothing until released: the visited name opens from what was kept, and the newer update waits for the next page load.
      source.setUpdates(NAME, [files('one'), files('two')])
      source.hold()
      source.forget()
      {
        const started = await launch(profile)
        app = started.app
        const chrome = started.chrome
        const reopened = await visit(chrome, 'pointer update one')
        check(`a visited name opens from its kept update while its source has answered nothing (${String(source.answered())} answered; ${JSON.stringify(reopened.info)})`, reopened.ok && source.answered() === 0)
        check(`the copy it opened from is the one kept for the same space as before (${String(space)})`, space !== undefined && space === (await keptRows(app!))[0]?.partition)

        // The look for a newer update is held with the rest of the source's answers: it asks, and waits.
        const asked = await waitFor(() => source.requests.some((path) => path.startsWith('/pointer/')))
        check('the look for a newer update asks the source in the background', asked)
        source.release()
        const kept = await waitFor(async () => await keptIndex(app!) === 1, 30_000)
        check('the newer update is found and kept in the space', kept)
        // A file the page asks for after the look came to its end is the read that tells the browser a newer update is held: it has not been read before, so it is asked of the integration.
        const dataDuring = await dataOf(app!, chrome)
        const stillOne = (await activeTabInfo(chrome)).title === 'pointer update one' && dataDuring?.text === 'data one'
        check(`the page being read still shows the update it opened with, and a file it asks for now comes from it (${JSON.stringify(dataDuring)})`, stillOne)

        const next = await visit(chrome, 'pointer update two')
        const dataAfter = await dataOf(app!, chrome)
        check(`the next page load shows the newer update, files included (${JSON.stringify(next.info)}, ${JSON.stringify(dataAfter)})`, next.ok && dataAfter?.text === 'data two')
        check(`a file of the newer update is not taken for the one the older update gave: the entity tag names the version (${String(dataDuring?.etag)} then ${String(dataAfter?.etag)})`, dataDuring?.etag !== undefined && dataDuring.etag !== null && dataAfter?.etag !== undefined && dataAfter.etag !== null && dataDuring.etag !== dataAfter.etag && dataDuring.etag.includes('update-0') && dataAfter.etag.includes('update-1'))
        expect(dataAfter?.text).toBe('data two')
        expect(reopened.ok && source.answered() > 0 && asked && kept && stillOne && next.ok).toBe(true)
        await closeElectronApp(app!, APP_CLOSE_RACE_MS, { keepProfile: true })
        app = undefined
      }

      // The same profile once more, now a source that holds the first update only: the name was followed to the second, so what this source can give is older than the name has been, and it keeps the page it was followed to.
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
        check(`a source that holds only older updates leaves the name on the update it was followed to (${JSON.stringify(await activeTabInfo(started.chrome))}, ${JSON.stringify(data)}, kept ${String(index)})`, kept.ok && !older.ok && data?.text === 'data two' && index === 1)
        check('the source was asked for the newest update and answered, so the older update was refused, not never looked for', asked && answered)
        expect(kept.ok && !older.ok && asked && answered).toBe(true)
        expect(data?.text).toBe('data two')

        // Another site's page that frames the name is another space: nothing is kept for it, so it follows the newest update the source gives, which is older than the one the first space was followed to, and leaves the first space's copy alone.
        await clickAddressBarRetrying(started.chrome, EMBEDDER)
        const second = await waitFor(async () => (await keptRows(app!)).length === 2, 60_000)
        const rows = await keptRows(app)
        const first = rows.find((row) => row.partition === space)
        const other = rows.find((row) => row.partition !== space)
        check(`a page of another site that frames the name has a space of its own, which follows the newest update the source gives and does not touch the first space's (${JSON.stringify(rows)})`, second && first?.index === 1 && other?.index === 0 && other.name === NAME)
        expect(second && first?.index === 1 && other?.index === 0).toBe(true)

        // A copy that fails its check is never shown: it is deleted, and the name, which may not go back to the older update the source holds, is unavailable until the source gives an update at least as new.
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
        check(`a copy that fails its check is not shown, and the older update the source holds is not taken in its place: the integration says so (${JSON.stringify([info.title, refusal?.says])})`, refusal?.title === 'Cannot check this site right now' && refusal.says?.includes('older than the one this space followed') === true && info.address === ADDRESS)
        expect(refusal?.title).toBe('Cannot check this site right now')
        // The failure of a mount is remembered for a few seconds, so the address is typed again until the page comes.
        source.setUpdates(NAME, [files('one'), files('two')])
        let recovered = await waitForTab(started.chrome, { title: 'pointer update two' }, 1)
        await waitFor(async () => { recovered = await visit(started.chrome, 'pointer update two', 12_000); return recovered.ok }, 90_000)
        check(`once the source gives an update as new as the one followed, the name opens again from it (${JSON.stringify(recovered.info)})`, recovered.ok)
        expect(recovered.ok).toBe(true)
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
