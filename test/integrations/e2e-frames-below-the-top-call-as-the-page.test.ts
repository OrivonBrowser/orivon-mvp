// A frame below a page's top frame never makes a call of its own. Every call the browser holds to the document that made it
// (`src/broker/transport/page-leaving.ts`) is sent by a tab's top frame: the preload that carries the page's `orivon`, `window.ethereum`, `window.nostr`
// and `window.webln` does not run in a frame below it, so the frame has none of them, and the control channel refuses any other sender
// (`src/broker/transport/tests/ipc-subframe-sender.test.ts`). The one way a script of a frame reaches the wallet is the page's own API: a frame of the
// page's origin (a plain one or a `srcdoc` one) calls its parent's, which is a call of the top frame, and the browser cannot tell it from one the
// page makes itself. So such a call is the page's: it lives with the page's document, whatever its frame does, and the page's reload ends it as any other.
//
// This spec is the proof that nothing below the top frame needs a document of its own; the Account is the one that waits (as in e2e-account-waits.test.ts).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-frames-below-the-top-call-as-the-page.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { cancelOffered, confirmGone, pressConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { startSeriesChain } from '../support/series-chain-fixture.js'
import type { RunningSeriesChain } from '../support/series-chain-fixture.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'
import { registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'
import { allowOnThisSite, request } from './ethereum-support.js'
import type { Dapp } from './ethereum-support.js'
import { KEYS_ORIGIN, KEYS_PRINCIPAL, WAIT_ORIGIN, WAIT_PRINCIPAL, accountState, installFrom, launchAccountRig, misbehave } from './third-party-account-support.js'
import type { AccountRun } from './third-party-account-support.js'
import { giveDeviceKey } from './third-party-account-series-support.js'

const HTML = 'text/html; charset=utf-8'
const TEN_MINUTES_MS = 10 * 60_000

/** What a script of a frame is given by the browser for a page: the page's own API and the wallet providers. */
const SURFACES = ['orivon', 'ethereum', 'nostr', 'webln', 'OrivonProviders'] as const

// The frame that calls its parent's provider when the page asks it to, and keeps what came of it for the page to read.
const FRAME_CALL_JS = `
window.addEventListener('message', async (event) => {
  if (event.source !== parent) return
  window.__call = undefined
  try {
    window.__call = { ok: true, result: await parent.ethereum.request(event.data) }
  } catch (error) {
    window.__call = { ok: false, code: error && error.code, message: error && error.message }
  }
})
`

const servers: AppServer[] = []
let chain: RunningSeriesChain
let run: AccountRun
let app: ElectronApplication
let chrome: Page
let top: AppServer
let other: AppServer
let view: Page

beforeAll(async () => {
  // The page connects to window.ethereum, which needs a node to read the chain from: the suite stands one, a small chain on loopback that the launch is pointed at.
  chain = await startSeriesChain()
  run = await launchAccountRig({ env: { ORIVON_TEST_ETH_RPC: chain.url } })
  app = run.app
  chrome = run.chrome
  await stubNativeDialogs(app)
  // Two Accounts are installed before the page loads, as a person who has them has them when a site is opened: with fewer the wallet has nothing to ask the person to choose between.
  for (const [origin, principal] of [[KEYS_ORIGIN, KEYS_PRINCIPAL], [WAIT_ORIGIN, WAIT_PRINCIPAL]] as const) {
    const installed = await installFrom(app, origin, ['keys'])
    expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
    await accountState(app, principal)
  }
  await giveDeviceKey(app, WAIT_PRINCIPAL)
  // The frame of another origin is served by a second server: a port of its own is an origin of its own.
  other = await startAppServer({ '/frame.html': { type: HTML, body: '<!doctype html><title>other</title><body>other origin</body>' } })
  top = await startAppServer({
    '/': {
      type: HTML,
      body: [
        '<!doctype html><title>frames</title><body>',
        '<iframe src="/frame.html"></iframe>',
        `<iframe src="${other.origin}/frame.html"></iframe>`,
        '<iframe srcdoc="<!doctype html><title>srcdoc</title><body>srcdoc</body>"></iframe>',
        '<iframe sandbox="allow-scripts" src="/sandboxed.html"></iframe>',
        '</body>'
      ].join('\n')
    },
    '/frame.html': { type: HTML, body: '<!doctype html><title>frame</title><body><script src="/frame-call.js"></script><iframe src="/leaf.html"></iframe></body>' },
    '/frame-2.html': { type: HTML, body: '<!doctype html><title>frame two</title><body><script src="/frame-call.js"></script>frame two</body>' },
    '/leaf.html': { type: HTML, body: '<!doctype html><title>leaf</title><body>leaf</body>' },
    '/sandboxed.html': { type: HTML, body: '<!doctype html><title>sandboxed</title><body>sandboxed</body>' },
    '/frame-call.js': { type: 'text/javascript', body: FRAME_CALL_JS }
  })
  servers.push(top, other)
  // A site the browser knows, as the question of its first wallet call offers the installed Accounts to it.
  await registerBareSite(app, top.origin, 'frames-below-the-top')
  view = await visit(app, chrome, `${top.origin}/`)
}, 180_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await run?.close().catch(() => {})
  await chain?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface FrameFacts {
  readonly url: string
  /** `typeof` of each name a page is given, as the frame's own script reads it. */
  readonly surfaces: Record<string, string>
  /** What a read of the top frame's provider by this frame comes to: its type, or the name of the error the engine threw. */
  readonly parentProvider: string
}

/** The facts of every frame of the tab showing `url`, the top frame first, read by the main process in each frame's own world, so a frame of another origin or a sandboxed one is read too. */
async function framesOf (url: string): Promise<FrameFacts[]> {
  return await app.evaluate(async ({ webContents }, [target, names]) => {
    const tab = webContents.getAllWebContents().find((contents) => contents.getURL() === target)
    if (tab === undefined) throw new Error(`no tab shows ${String(target)}`)
    const read = `(() => {
      const surfaces = {}
      for (const name of ${JSON.stringify(names)}) surfaces[name] = typeof window[name]
      let parentProvider
      try { parentProvider = window.parent === window ? 'top' : typeof window.parent.ethereum } catch (error) { parentProvider = error.name }
      return { url: location.href, surfaces, parentProvider }
    })()`
    const facts: unknown[] = []
    for (const frame of tab.mainFrame.framesInSubtree) facts.push(await frame.executeJavaScript(read))
    return facts
  }, [url, SURFACES] as const) as FrameFacts[]
}

it('[app:frames-below-the-top-call-as-the-page] gives a frame below the top frame none of the page\'s API or wallet providers, whatever its origin, and the cross-origin and sandboxed ones cannot reach the top frame\'s', async () => {
  const frames = await framesOf(`${top.origin}/`)
  const byUrl = (url: string): FrameFacts => {
    const found = frames.find((frame) => frame.url === url)
    if (found === undefined) throw new Error(`no frame at ${url} among ${JSON.stringify(frames.map((frame) => frame.url))}`)
    return found
  }
  const everyUndefined = Object.fromEntries(SURFACES.map((name) => [name, 'undefined']))

  // The top frame is the control: the page is given all of them, so what the frames below lack is the frame's, not the page's.
  const topFrame = byUrl(`${top.origin}/`)
  for (const name of ['orivon', 'ethereum', 'nostr', 'webln'] as const) expect(topFrame.surfaces[name], `the top frame has no ${name}`).toBe('object')

  const below = [`${top.origin}/frame.html`, `${top.origin}/leaf.html`, 'about:srcdoc', `${other.origin}/frame.html`, `${top.origin}/sandboxed.html`]
  expect(frames.map((frame) => frame.url).sort()).toEqual([`${top.origin}/`, ...below].sort())
  for (const url of below) expect(byUrl(url).surfaces, url).toEqual(everyUndefined)

  // A frame of the page's own origin, plain or `srcdoc`, reads its parent's provider: that is the page's own API, reached from the page's frame.
  expect(byUrl(`${top.origin}/frame.html`).parentProvider).toBe('object')
  expect(byUrl('about:srcdoc').parentProvider).toBe('object')
  // One of another origin, or one the page sandboxed, is not let in by the engine.
  expect(byUrl(`${other.origin}/frame.html`).parentProvider).toBe('SecurityError')
  expect(byUrl(`${top.origin}/sandboxed.html`).parentProvider).toBe('SecurityError')
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** Answers the question of a wallet code with the Account of the site `where` picked and Allow on this site. */
async function allowWith (where: string): Promise<void> {
  const question = await waitQuestion(app)
  await question.waitForSelector('.q:not(.arming)')
  const asked = await readQuestion(question)
  expect(asked.options.some((option) => option.includes(where)), `the Account is among those that could answer: ${JSON.stringify(asked)}`).toBe(true)
  await question.locator('.q .q-option').filter({ hasText: where }).first().click()
  await answerQuestion(app, 'Allow on this site')
}

/** How many requests of `type` the Account was told are over. */
async function toldOver (type: string): Promise<number> {
  return (await accountState(app, WAIT_PRINCIPAL)).cancelled.filter((each) => each === type).length
}

it('[app:frames-below-the-top-call-as-the-page] holds a call a frame makes through its parent\'s provider to the page\'s document: the frame changing its hash, leaving or being removed ends nothing, and the page\'s reload ends it', async () => {
  const dapp: Dapp = { server: top, view }

  const connecting = request(dapp, 'eth_requestAccounts')
  await allowWith('Fixture Keys')
  const connected = await connecting
  if (!connected.ok) throw new Error(`the dApp was not connected: ${JSON.stringify(connected)}`)
  const [address] = connected.result as string[]

  // The Account takes ten minutes: only what ends the call ends it. The page asks a frame of its own origin to sign, and the frame calls its parent's provider.
  await misbehave(app, WAIT_PRINCIPAL, { holdMs: TEN_MINUTES_MS })
  const told = await toldOver('eth-personal-message')
  await view.evaluate(([call]) => {
    const frame = document.querySelector('iframe[src="/frame.html"]') as HTMLIFrameElement
    frame.contentWindow?.postMessage(call, '*')
  }, [{ method: 'personal_sign', params: [`0x${Buffer.from('Log in to the exchange').toString('hex')}`, address] }])
  await allowOnThisSite(app)
  const sheet = await waitConfirm(app)
  await pressConfirm(sheet)
  const frameCall = async (): Promise<unknown> => await view.evaluate(() => ((document.querySelector('iframe[src="/frame.html"]') as HTMLIFrameElement).contentWindow as unknown as { __call: unknown }).__call)
  const asked = await waitFor(async () => (await accountState(app, WAIT_PRINCIPAL)).asked.includes('eth-personal-message'), 30_000)
  expect(asked, `the Account was never asked: ${JSON.stringify(await frameCall())} ${JSON.stringify(await accountState(app, WAIT_PRINCIPAL))}`).toBe(true)
  expect(await waitFor(async () => await cancelOffered(sheet), 20_000), 'the sheet does not offer Cancel while the Account works').toBe(true)

  const stands = async (why: string): Promise<void> => {
    await delay(ABSENCE_SETTLE_MS)
    expect(await cancelOffered(sheet), `${why} took the sheet away`).toBe(true)
    expect(await toldOver('eth-personal-message'), `${why} told the Account the call is over`).toBe(told)
  }

  // The frame's own hash changes, then the frame goes to another document, then it is removed: the call is the page's, so none of it is the call's end.
  await view.evaluate(() => {
    const frame = document.querySelector('iframe[src="/frame.html"]') as HTMLIFrameElement
    if (frame.contentWindow !== null) frame.contentWindow.location.hash = '#moved'
  })
  await stands('a hash change in the frame')
  await view.evaluate(() => {
    const frame = document.querySelector('iframe[src="/frame.html"]') as HTMLIFrameElement
    frame.contentWindow?.location.replace('/frame-2.html')
  })
  expect(await waitFor(async () => await view.evaluate(() => (document.querySelector('iframe[src="/frame.html"]') as HTMLIFrameElement | null)?.contentWindow?.location.pathname === '/frame-2.html'), 10_000), 'the frame did not go to its other document').toBe(true)
  await stands('the frame leaving its document')
  await view.evaluate(() => { document.querySelector('iframe[src="/frame.html"]')?.remove() })
  await stands('the frame being removed')

  // The page's own document is the one that ends it.
  await view.evaluate(() => { setTimeout(() => { location.reload() }, 0) })
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet stayed after the page that asked left').toBe(true)
  expect(await waitFor(async () => await toldOver('eth-personal-message') === told + 1, 20_000), 'the Account was never told the page left').toBe(true)
  await misbehave(app, WAIT_PRINCIPAL, { holdMs: 0 })
  expect(await questionGone(app) && await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
