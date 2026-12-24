// A developer edits the manifest of a page served from their own computer while Orivon runs, and reloads. Through the real address bar,
// reload button and question panel, with developer mode forced off: what was granted stays, and only what the manifest asks beyond it is asked about.
// Needs the e2e build: node scripts/build/build-e2e.mjs
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { answerAccepting, noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { appManifest, pageCall, startAppServer } from './app-behaviour-support.js'
import type { Route } from './app-behaviour-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

type Capabilities = Parameters<typeof appManifest>[1]
type Grants = Record<string, string[]>

const PAGE = '<!doctype html><meta charset="utf-8"><title>local app</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>local app</body>'

it('[app:local-manifest-edit-is-asked-on-reload] a local page whose manifest changed is asked, at the next reload, about what it wants beyond what it holds, and keeps what it was granted', async () => {
  const manifest = (capabilities: Capabilities): Route => ({ type: 'application/json', body: JSON.stringify(appManifest('edited', capabilities)) })
  // Read at each request, so an edit is served from the next one on.
  const files: Record<string, Route> = {
    '/': { type: 'text/html; charset=utf-8', body: PAGE },
    '/.well-known/orivon.json': manifest({ net: { https: { connect: ['api.example.com:443'] } } })
  }
  const server = await startAppServer(files)
  const { app, chrome } = await launchShell({ env: { ORIVON_DEV_ORIGINS: '0' } })
  /** The tab's page, which is a new one each time the tab is rebuilt. */
  const view = (): Page | undefined => findViewShowing(app, chrome, `${server.origin}/`) as Page | undefined
  /** What the page holds, read by a script of its own. */
  const grants = async (): Promise<Grants | undefined> => {
    const page = view()
    return page === undefined ? undefined : await pageCall(server, page, async () => {
      const held = await (globalThis as unknown as { orivon: { app: { grants: () => Promise<Array<{ capability: string, patterns: string[] }>> } } }).orivon.app.grants()
      return Object.fromEntries(held.map((grant) => [grant.capability, grant.patterns]))
    }).catch(() => undefined)
  }
  const expectHeld = async (wanted: Grants, when: string): Promise<void> => {
    await waitFor(async () => JSON.stringify(await grants()) === JSON.stringify(wanted), 25_000)
    expect(await grants(), when).toEqual(wanted)
  }
  const reloadsUnasked = async (when: string): Promise<void> => {
    await chrome.click('#reload')
    await delay(ABSENCE_SETTLE_MS)
    expect(await questionGone(app), when).toBe(true)
  }
  try {
    await stubNativeDialogs(app)
    void visit(app, chrome, `${server.origin}/`).catch(() => {})
    await answerAccepting(app)
    await expectHeld({ 'https.connect': ['api.example.com:443'] }, 'after the first question')
    await reloadsUnasked('a manifest that did not change is asked about nothing')

    // More of what it holds, and one it never asked for: one question, and the page holds both once it is answered.
    files['/.well-known/orivon.json'] = manifest({ net: { https: { connect: ['api.example.com:443', 'cdn.example.com:443'] } }, fs: {} })
    await chrome.click('#reload')
    await answerAccepting(app)
    const both = { 'https.connect': ['api.example.com:443', 'cdn.example.com:443'], fs: [] }
    await expectHeld(both, 'after the edited manifest was allowed')
    // The page was loaded again with the policy its new grants make, so it may reach what it was just allowed.
    const policy = await (view() as Page).evaluate(async () => {
      const refused = new Promise<string>((resolve) => { document.addEventListener('securitypolicyviolation', (event) => { resolve(event.blockedURI) }, { once: true }) })
      const quiet = new Promise<string>((resolve) => { setTimeout(() => { resolve('allowed') }, 1_500) })
      void fetch('https://cdn.example.com/').catch(() => {})
      return await Promise.race([refused, quiet])
    })
    expect(policy).toBe('allowed')

    files['/.well-known/orivon.json'] = manifest({ net: { https: { connect: ['api.example.com:443'] } } })
    await reloadsUnasked('a manifest that asks for less is asked about nothing')
    await expectHeld(both, 'and nothing is taken away')
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
    await server.close()
  }
}, QA_TEST_TIMEOUT_MS * 2)
