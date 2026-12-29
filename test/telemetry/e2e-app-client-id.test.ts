// `orivon.app.clientId`: a page that declares and is granted `install.id` gets this computer's id for its own origin, an HMAC-SHA256 of a domain label
// and the origin under the install id: the same on every call and across a restart, different for another origin, and never the install id itself. It
// exists only while the person's acceptance of usage statistics is live: with that off, withdrawn, or in a private window the call rejects
// `unavailable`, and a page without the grant is refused `denied` whatever the statistics say. In a private window `orivon.integrations.installed` is
// refused the same way, whatever the grant. Driven from a real page over the real IPC pipe against a loopback stand-in for the statistics server,
// whose first report names the install id the expected value is computed from.
//
// The pages are loopback origins made apps by the developer-only registration, so the e2e build is required:
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/telemetry/e2e-app-client-id.test.ts
import { createHmac } from 'node:crypto'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { NOTICE_VERSION } from '../../src/telemetry/consent.js'
import type { ConsentRecord } from '../../src/telemetry/consent.js'
import { SystemStore } from '../../src/telemetry/system-store.js'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, profileDirOf } from '../support/launch-electron.mjs'
import { launchShell, visit } from '../support/qa-helpers.js'
import { answerQuestion, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { startIngest, telemetryHomeFolder } from '../support/telemetry-ingest.js'
import type { Ingest } from '../support/telemetry-ingest.js'

const TEST_TIMEOUT_MS = 300_000
const HEX64 = /^[0-9a-f]{64}$/
const ROW_WORDS = 'Recognise this computer on this site'
const ACCEPTED: ConsentRecord = { state: 'accepted', atMs: Date.now(), noticeVersion: NOTICE_VERSION, source: 'welcome', everAccepted: true }
const WITHDRAWN: ConsentRecord = { ...ACCEPTED, state: 'declined', source: 'settings' }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

type Answer = { readonly ok: true, readonly id: string, readonly again: string } | { readonly ok: false, readonly code: string | undefined }

/** What `orivon.app.clientId()` answers on two calls, or the code it was refused with. Closes over nothing: it runs in the page. */
async function idOrCode (): Promise<Answer> {
  const orivon = (window as unknown as { orivon: { app: { clientId: () => Promise<string> } } }).orivon
  try {
    const id = await orivon.app.clientId()
    return { ok: true, id, again: await orivon.app.clientId() }
  } catch (error) {
    return { ok: false, code: (error as { code?: string }).code }
  }
}

type Listed = { readonly ok: true, readonly count: number } | { readonly ok: false, readonly code: string | undefined }

/** What `orivon.integrations.installed()` answers, as a count, or the code it was refused with. Closes over nothing: it runs in the page. */
async function listedOrCode (): Promise<Listed> {
  const orivon = (window as unknown as { orivon: { integrations: { installed: () => Promise<readonly unknown[]> } } }).orivon
  try {
    return { ok: true, count: (await orivon.integrations.installed()).length }
  } catch (error) {
    return { ok: false, code: (error as { code?: string }).code }
  }
}

const hmacOf = (installId: string, origin: string): string => createHmac('sha256', installId).update(`orivon-client-id-v1\0${origin}`).digest('hex')

/** The shell with usage statistics running against the loopback server, on the consent `home` holds. */
const statistics = (home: string, ingest: Ingest, extra: Record<string, string> = {}): Record<string, string> => ({
  ORIVON_DEV_ORIGINS: '1',
  ORIVON_TELEMETRY: 'on',
  ORIVON_TELEMETRY_HOME: home,
  ORIVON_TELEMETRY_URL: ingest.url,
  ORIVON_TELEMETRY_TICK_MS: '300',
  ORIVON_TELEMETRY_ASSUME_ACTIVE: '1',
  ...extra
})

/** The install id a first report names: the key the id for a site is made under, which only a report to the server ever shows. */
async function installIdOf (ingest: Ingest): Promise<string | undefined> {
  const seen = await waitFor(() => ingest.requests.some((request) => typeof request.body['installId'] === 'string'), 30_000)
  return seen ? ingest.requests.find((request) => typeof request.body['installId'] === 'string')?.body['installId'] as string : undefined
}

/** Asks the person for `install.id` from the page, and answers the question with `label`. */
async function requestAndAnswer (app: ElectronApplication, server: AppServer, view: Page, label: string): Promise<{ granted: boolean, asked: string }> {
  const asking = pageCall(server, view, async () => {
    const orivon = (window as unknown as { orivon: { app: { requestGrant: (r: { capability: string }) => Promise<boolean> } } }).orivon
    return await orivon.app.requestGrant({ capability: 'install.id' })
  })
  const question = await readQuestion(await waitQuestion(app))
  await answerQuestion(app, label)
  return { granted: await asking, asked: JSON.stringify(question) }
}

it('[app:client-id-needs-the-grant] [app:client-id-is-this-computers-id-for-this-site] [app:client-id-needs-usage-statistics] [app:installed-list-is-unavailable-in-a-private-window] a page granted install.id gets this computer\'s id for its own origin while usage statistics are on, and is refused without the grant or without them; in a private window the installed list is refused too', async () => {
  const ingest = await startIngest()
  const folder = await telemetryHomeFolder()
  const system = new SystemStore(folder.home)
  await system.writeConsent(ACCEPTED)
  const first = await startAppServer()
  const second = await startAppServer()
  const refused = await startAppServer()
  const manifest = appManifest('client-id', { secrets: {}, install: { id: true }, integrations: { list: true } })
  const grants = [{ capability: 'secrets', patterns: [] }, { capability: 'install.id', patterns: [] }, { capability: 'integrations.list', patterns: [] }] as const
  const running: { app?: ElectronApplication, profile?: string } = {}
  try {
    await runPhase('app-client-id-on', async (check) => {
      const shell = await launchShell({ env: statistics(folder.home, ingest) })
      running.app = shell.app
      const kept = profileDirOf(shell.app)
      if (kept !== undefined) running.profile = kept
      await stubNativeDialogs(shell.app)
      const installId = await installIdOf(ingest)
      check(`the statistics server hears the install id the id is made under (${String(installId)})`, installId !== undefined && /^[0-9a-f]{32}$/.test(installId))
      if (installId === undefined) return

      // Declared, but never granted: refused whatever the statistics say, also after the person answered Deny.
      await grantApp(shell.app, refused.origin, manifest, [{ capability: 'secrets', patterns: [] }])
      const refusedView = await visit(shell.app, shell.chrome, `${refused.origin}/`)
      const deny = await requestAndAnswer(shell.app, refused, refusedView, 'Deny')
      check(`[app:client-id-needs-the-grant] the question says what the site gets, in the row's words, that the id is the same in every profile on this computer, and that it needs usage statistics (${deny.asked})`, deny.asked.includes(ROW_WORDS) && deny.asked.includes('every profile on this computer') && deny.asked.includes('usage statistics'))
      const afterDeny = await pageCall(refused, refusedView, idOrCode)
      check(`[app:client-id-needs-the-grant] and it stays refused after a Deny (${JSON.stringify(afterDeny)})`, !deny.granted && !afterDeny.ok && afterDeny.code === 'denied')
      await grantApp(shell.app, first.origin, manifest, [{ capability: 'secrets', patterns: [] }])
      const view = await visit(shell.app, shell.chrome, `${first.origin}/`)
      const before = await pageCall(first, view, idOrCode)
      check(`[app:client-id-needs-the-grant] a page that declared install.id but was not granted it is refused: denied (${JSON.stringify(before)})`, !before.ok && before.code === 'denied')

      // Granted by answering the question the way a person does.
      const allow = await requestAndAnswer(shell.app, first, view, 'Allow')
      check('Allow resolves true', allow.granted)
      const own = await pageCall(first, view, idOrCode)
      const ownId = own.ok ? own.id : ''
      check(`[app:client-id-is-this-computers-id-for-this-site] the id is 64 lower-case hex characters, the same on the next call (${JSON.stringify(own)})`, own.ok && HEX64.test(own.id) && own.id === own.again)
      check('[app:client-id-is-this-computers-id-for-this-site] it is the HMAC of the origin under the install id, and never the install id itself', ownId === hmacOf(installId, first.origin) && ownId !== installId && !ownId.includes(installId))

      // Another origin is another id.
      await grantApp(shell.app, second.origin, manifest, grants)
      const otherView = await visit(shell.app, shell.chrome, `${second.origin}/`)
      const other = await pageCall(second, otherView, idOrCode)
      check(`[app:client-id-is-this-computers-id-for-this-site] another origin gets another id, made the same way (${JSON.stringify(other)})`, other.ok && HEX64.test(other.id) && other.id !== ownId && other.id === hmacOf(installId, second.origin))

      // Withdrawing the acceptance, from any profile, takes the id away at once; accepting again gives the same one back.
      const firstAgain = await visit(shell.app, shell.chrome, `${first.origin}/`)
      await system.writeConsent(WITHDRAWN)
      const withdrawn = await pageCall(first, firstAgain, idOrCode)
      check(`[app:client-id-needs-usage-statistics] with the acceptance withdrawn the granted page is refused: unavailable (${JSON.stringify(withdrawn)})`, !withdrawn.ok && withdrawn.code === 'unavailable')
      await system.writeConsent(ACCEPTED)
      const accepted = await pageCall(first, firstAgain, idOrCode)
      check(`[app:client-id-needs-usage-statistics] and accepting again gives the same id back (${JSON.stringify(accepted)})`, accepted.ok && accepted.id === ownId)
    })

    // A restart on the same profile and the same acceptance: the same id for the same origin.
    if (running.app !== undefined && running.profile !== undefined) {
      const profile = running.profile
      await closeElectronApp(running.app, APP_CLOSE_RACE_MS, { keepProfile: true })
      delete running.app
      await runPhase('app-client-id-restart', async (check) => {
        const shell = await launchShell({ reuseProfile: profile, env: statistics(folder.home, ingest) })
        running.app = shell.app
        await stubNativeDialogs(shell.app)
        const installId = await installIdOf(ingest)
        await grantApp(shell.app, first.origin, manifest, grants)
        const view = await visit(shell.app, shell.chrome, `${first.origin}/`)
        const again = await pageCall(first, view, idOrCode)
        check(`[app:client-id-is-this-computers-id-for-this-site] after a restart the same origin gets the same id (${JSON.stringify(again)})`, installId !== undefined && again.ok && again.id === hmacOf(installId, first.origin))
        await closeElectronApp(shell.app)
        delete running.app
      })
    }

    // Usage statistics turned off before the browser starts, and a private window with them on: no id.
    await runPhase('app-client-id-off', async (check) => {
      await system.writeConsent(WITHDRAWN)
      const shell = await launchShell({ env: statistics(folder.home, ingest) })
      running.app = shell.app
      await grantApp(shell.app, first.origin, manifest, grants)
      const view = await visit(shell.app, shell.chrome, `${first.origin}/`)
      const off = await pageCall(first, view, idOrCode)
      check(`[app:client-id-needs-usage-statistics] a browser started with usage statistics off refuses the granted page: unavailable (${JSON.stringify(off)})`, !off.ok && off.code === 'unavailable')
      const listed = await pageCall(first, view, listedOrCode)
      check(`[app:installed-list-is-unavailable-in-a-private-window] the installed list needs no usage statistics: a normal window answers it (${JSON.stringify(listed)})`, listed.ok && listed.count > 0)
      await closeElectronApp(shell.app)
      delete running.app

      await system.writeConsent(ACCEPTED)
      const priv = await launchShell({ args: ['--orivon-private'], env: statistics(folder.home, ingest) })
      running.app = priv.app
      await grantApp(priv.app, first.origin, manifest, grants)
      const privateView = await visit(priv.app, priv.chrome, `${first.origin}/`)
      const inPrivate = await pageCall(first, privateView, idOrCode)
      check(`[app:client-id-needs-usage-statistics] a private window refuses it though the acceptance is live: unavailable (${JSON.stringify(inPrivate)})`, !inPrivate.ok && inPrivate.code === 'unavailable')
      const privateList = await pageCall(first, privateView, listedOrCode)
      check(`[app:installed-list-is-unavailable-in-a-private-window] a private window refuses the installed list too, though it is granted: unavailable (${JSON.stringify(privateList)})`, !privateList.ok && privateList.code === 'unavailable')
    })
  } finally {
    if (running.app !== undefined) await closeElectronApp(running.app)
    await first.close()
    await second.close()
    await refused.close()
    await ingest.close()
    await folder.remove()
  }
}, TEST_TIMEOUT_MS)
