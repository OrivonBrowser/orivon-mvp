// A name resolver for a namespace of its own, installed from a site at a fixture .eth name: the install adds it and offers a
// restart, the namespace is not routed in the run that installed it, and after the browser starts again on the same profile
// the host-resolver rules map it to the verifier, whose certificate the page accepts, so a name under it is asked of the installed
// resolver, which holds nothing for it, and the verifier answers with its own page ("Nothing here"). Removing the resolver keeps
// the mapping until the next start, and the name then has no resolver at all.
// The installing site is at a .eth name, never loopback: a loopback site's rows are not kept across a restart.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-namespace-relaunch.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { delay, evaluateRetrying, findChrome, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { FIXTURE_NAMESPACE, fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
const NAME = 'site.fixturens'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string, ids?: readonly string[], restartFor?: readonly string[], refusals?: ReadonlyArray<{ code: string, words: string }> }>
  readonly removals: Array<{ ok: boolean, reason?: string }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], removals: [...hook.removals] } as Hook
  })
}

async function startInstall (app: ElectronApplication): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `${ORIGIN}/`)
}

async function startRemoval (app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate((_, removed) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(removed as string)
  }, `${ORIGIN}#${id}`)
}

async function outcome (app: ElectronApplication, count: number): Promise<Hook['outcomes'][number]> {
  expect(await waitFor(async () => (await hookState(app)).outcomes.length === count, 90_000)).toBe(true)
  return (await hookState(app)).outcomes[count - 1]!
}

/** The addresses Chromium's host resolver gives `name` in the default session: the mapping the launch rules made, or none. */
async function addressesOf (app: ElectronApplication, name: string): Promise<string[]> {
  return await app.evaluate(async ({ session }, host) => {
    try {
      return (await session.defaultSession.resolveHost(host as string)).endpoints.map((endpoint) => endpoint.address)
    } catch {
      return []
    }
  }, name)
}

/** The panel once it shows the question that begins `start`; the one before it may still be going. */
async function questionStarting (app: ElectronApplication, start: string): Promise<Page> {
  let found: Page | undefined
  const ok = await waitFor(async () => {
    let page: Page
    try {
      page = await waitQuestion(app, 3_000)
    } catch {
      return false
    }
    if (!(await readQuestion(page)).message.startsWith(start)) return false
    found = page
    return true
  }, 60_000)
  expect(ok).toBe(true)
  return found as Page
}

const installedKeys = (userData: string): string[] => readInstalledEntries(userData).filter((entry) => entry.type === 'name-resolution').map((entry) => `${entry.id}|${entry.key}`)

it('[app:integration-namespace-needs-restart] a resolver for a new namespace is added, the person is offered a restart, and the namespace opens at the verifier after the browser starts again on the same profile', async () => {
  await runPhase('namespace-relaunch', async (check) => {
    const resolver = await withDeclaredTree(fixturensResolverFiles())
    const rig = await startRig({ resolver }, {})
    try {
      // The run that installs it: the page is added, the namespace is not routed yet.
      let app = await launchPhase(rig, { names: { [SITE]: 'resolver' } })
      await stubNativeDialogs(app)
      const profile = profileOf(app)
      check(`before the install the namespace maps nowhere (${JSON.stringify(await addressesOf(app, NAME))})`, (await addressesOf(app, NAME)).length === 0)

      await startInstall(app)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(asking)
      check(`the question adds the one integration the site offers (${asked.title})`, asked.title === 'Add Fixture names to your browser?')
      check(`it has a row for the name resolver (${JSON.stringify(asked.choices)})`, asked.choices.some((row) => row.startsWith('Name resolver: ')))
      await answerQuestion(app, 'Add to browser')

      const restart = await questionStarting(app, 'Restart Orivon')
      await restart.waitForSelector('.q:not(.arming)')
      const said = await readQuestion(restart)
      check(`the restart question says which names open (${said.message})`, said.message === `Restart Orivon to open ${FIXTURE_NAMESPACE} names.`)
      check(`it offers Later and Restart now (${said.buttons.join(', ')})`, [...said.buttons].sort().join(',') === 'Later,Restart now')
      await answerQuestion(app, 'Later')

      const added = await outcome(app, 1)
      check(`the resolver is added and the namespace is named for the restart (${JSON.stringify(added)})`, added.outcome === 'installed' && JSON.stringify(added.restartFor) === JSON.stringify([FIXTURE_NAMESPACE]))
      check(`its row is kept for the next start (${JSON.stringify(installedKeys(profile))})`, JSON.stringify(installedKeys(profile)) === JSON.stringify([`${ORIGIN}#fixturens|${FIXTURE_NAMESPACE}`]))
      check('later asks nothing more', await questionGone(app))
      check(`in this run the namespace still maps nowhere (${JSON.stringify(await addressesOf(app, NAME))})`, (await addressesOf(app, NAME)).length === 0)
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // The next start on the same profile: the namespace is mapped to the verifier and its certificate is accepted.
      app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, reuse: profile })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      check(`the launch rules map the namespace to this computer (${JSON.stringify(await addressesOf(app, NAME))})`, (await addressesOf(app, NAME)).join() === '127.0.0.1')
      await clickAddressBarRetrying(chrome, `https://${NAME}/`)
      const opened = await waitForTab(chrome, { title: 'Nothing here' }, 60_000)
      check(`the verifier answered over its own certificate, which the page accepted (${JSON.stringify(opened.info)})`, opened.ok)
      const [view] = tabViews(app, chrome)
      const text = view === undefined ? '' : await evaluateRetrying(view, () => document.body.innerText)
      check(`its page names the name, and the installed resolver was asked and held nothing for it (${text.slice(0, 200)})`, text.includes(NAME) && !text.includes('No name resolver is on') && text.includes('gave no usable answer') && !/name-resolver|no usable record/.test(text))
      check('the sign of a certificate error is not there', !/privacy error|net::ERR|connection is not private/i.test(text))

      // A removal changes the rows at once and the mapping at the next start.
      await startRemoval(app, 'fixturens')
      expect(await waitFor(async () => (await hookState(app)).removals.length === 1, 30_000)).toBe(true)
      check('the removal succeeds', (await hookState(app)).removals[0]?.ok === true)
      check(`no row is left (${JSON.stringify(installedKeys(profile))})`, installedKeys(profile).length === 0)
      check('the mapping stays until the next start', (await addressesOf(app, NAME)).join() === '127.0.0.1')
      await delay(500)
      await clickAddressBarRetrying(chrome, `https://${NAME}/other`)
      check('and the name answers not found, as it does with no resolver', (await waitForTab(chrome, { title: 'Nothing here' }, 60_000)).ok)
      const unhandled = await waitFor(async () => {
        const [after] = tabViews(app, chrome)
        return after !== undefined && (await evaluateRetrying(after, () => document.body.innerText)).includes(`No name resolver is on for ${FIXTURE_NAMESPACE} names`)
      }, 30_000)
      check('now no resolver handles the name at all', unhandled)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, reuse: profile })
      check(`after the next start the removed namespace maps nowhere (${JSON.stringify(await addressesOf(app, NAME))})`, (await addressesOf(app, NAME)).length === 0)
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
