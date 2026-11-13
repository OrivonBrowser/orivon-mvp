// A computer whose proxy Orivon does not copy (here the environment's proxy variables, which no desktop setting carries) is carried by the bridge:
// every session is pointed at it, a name on the integration path opens through the name chain with the computer's proxy never asked about it, and an
// ordinary site reaches the computer's proxy by its name, as Chromium would have sent it. A proxy that asks for a sign-in, which Orivon cannot pass on,
// sends every session back to the system's own config at once: an ordinary site then goes the way Chromium takes it, and a name on the integration path
// shows the page that says why it cannot open. The report says each state in fixed words and the bridge's counts, and no address. The harness's fake
// proxy logs every request and tunnel. Linux only: the environment's variables are what carries the setting here.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-bridge.test.ts
import { afterAll, describe, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, mainOutput } from '../support/launch-electron.mjs'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { FIXTURE_NAMESPACE, fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startFakeSite } from '../web3/name-relay-support.js'
import { bridgePort, launchWithoutDesktop, ORDINARY, proxyEnvironment, report, reportedMirror, resolved, startLoggingProxy, visitReporting, waitForAnswer } from '../web3/system-proxy-support.js'
import { installResolverMappedAtLaunch, sheetOnceShown } from './held-namespace-support.js'

const LINUX = process.platform === 'linux'
const SITE = 'fixturens-resolver.eth'
const NAME = 'site.fixturens'
const PAGE_TITLE = 'live namespaces fixture'
const PAGE = { 'index.html': `<!doctype html><meta charset="utf-8"><title>${PAGE_TITLE}</title><body>opened from a resolver installed while the browser ran</body>` }
/** What the page behind the proxy's tunnel is titled (the fake site adds the path), and what the proxy itself serves for a plain request. */
const TUNNELLED_TITLE = 'ordinary through the bridge'
const PLAIN_TITLE = 'ordinary via the proxy'
const OWN = 'Own names'
/** What the sheet says once the computer's proxy has asked for a sign-in, as the report and the page word it. */
const SIGN_IN_SENTENCE = 'This network\'s proxy needs a sign-in Orivon cannot pass on, so names your integrations serve cannot open on it.'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 3 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 3 + 420_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The content identifier the fixture gateway gives `PAGE`: the same for the same files, so the resolver's table can name it before the rig that serves both exists. */
async function pageIdentifier (): Promise<string> {
  const probe = await startFixtureGateway({ page: PAGE }, {})
  try {
    return probe.roots['page']!
  } finally {
    await probe.close()
  }
}

/** Every session kind's answer for `url`, as one list of distinct answers. */
async function answersFor (app: ElectronApplication, url: string): Promise<string[]> {
  return [...new Set(Object.values(await resolved(app, url)))]
}

describe.skipIf(!LINUX)('a computer whose environment carries a proxy Orivon does not copy', () => {
  it('is carried by the bridge, which opens a name through the name chain and an ordinary site through the proxy by name, and gives way to the system when the proxy asks for a sign-in', async () => {
    await runPhase('bridge-environment-proxy', async (check) => {
      const cid = await pageIdentifier()
      const resolver = await withDeclaredTree(fixturensResolverFiles({ title: OWN, names: { [NAME]: { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } } } }))
      const rig = await startRig({ resolver, page: PAGE }, {})
      const proxy = await startLoggingProxy()
      const site = await startFakeSite(TUNNELLED_TITLE)
      proxy.tunnelTo('ordinary.test:8080', site.port)
      proxy.serve('ordinary.test:8080', PLAIN_TITLE)
      let running: ElectronApplication | undefined
      try {
        const app = await launchWithoutDesktop(async () => await launchPhase(rig, { names: { [SITE]: 'resolver' }, env: { ORIVON_TEST_KNOWN_NAMESPACES: FIXTURE_NAMESPACE, XDG_CURRENT_DESKTOP: 'XFCE', ...proxyEnvironment(proxy.url) } }))
        running = app
        await stubNativeDialogs(app)
        const chrome = findChrome(app)
        check('the mirror hands the setting to the bridge', await waitFor(() => mainOutput(app).includes('system proxy: carried by the bridge (environment, unsupported, unsupported)'), 90_000))
        const port = await bridgePort(app)
        const bridge = `PROXY 127.0.0.1:${String(port)}`
        await waitForAnswer(app, ORDINARY, new RegExp(`^${bridge.replace(/[.]/g, '\\.')}$`), 45_000)
        const ordinarySessions = await answersFor(app, 'https://ordinary.test/')
        const nameSessions = await answersFor(app, `https://${NAME}/`)
        check(`every session kind sends an ordinary site and a name to the bridge (${JSON.stringify([ordinarySessions, nameSessions])})`, JSON.stringify(ordinarySessions) === JSON.stringify([bridge]) && JSON.stringify(nameSessions) === JSON.stringify([bridge]))

        const added = await installResolverMappedAtLaunch(app)
        check(`the resolver is added with no restart named (${added})`, added === 'installed restartFor=[]')
        await clickAddressBarRetrying(chrome, `https://${NAME}/`)
        const shown = await waitForTab(chrome, { title: PAGE_TITLE }, 60_000)
        check(`the name opens through the bridge, from what the resolver named (${JSON.stringify(shown.info)})`, shown.ok)

        const ordinary = await visitReporting(app, chrome, ORDINARY, `${TUNNELLED_TITLE} /`, 40_000)
        check(`an ordinary site opens through the proxy, which was asked for it by its name (${JSON.stringify(ordinary)}; ${JSON.stringify(proxy.seen)})`, ordinary.result === 'page' && proxy.seen.includes('CONNECT ordinary.test:8080'))
        const own = await app.evaluate(async ({ net }, url) => {
          const response = await net.fetch(url).catch((error: unknown) => String(error))
          return typeof response === 'string' ? response : `${String(response.status)} ${await response.text()}`
        }, ORDINARY)
        check(`a request of main's own is carried too, the bridge's sign-in having been given in advance (${own})`, own.startsWith('200') && own.includes(TUNNELLED_TITLE))
        check('and the proxy was never asked about the name', proxy.seen.every((line) => !line.includes('fixturens') && !line.includes('.eth')))

        const carried = await reportedMirror(app, chrome)
        const detail = carried.detail
        check(`the report says the bridge carries the setting, why it was not copied, and what the bridge did (${JSON.stringify(detail)})`,
          detail?.state === 'bridged' && detail.config === 'bridge' && detail.mode === 'unsupported' && detail.reason === 'unsupported' && (detail.sessions?.bridge ?? 0) > 0 &&
          detail.bridge?.listening === true && (detail.bridge.ordinary.carried) >= 1 && (detail.bridge.integration.content + detail.bridge.integration.address) >= 1 && detail.bridge.signIns === 0)
        check('and no address, port or proxy is in it', !carried.text.includes(proxy.url) && !carried.text.includes(`:${String(port)}`))

        // The computer's proxy now wants a sign-in: the next connection the bridge makes through it is answered 407.
        proxy.askForSignIn(true)
        const second = await startFakeSite('second through the bridge')
        proxy.tunnelTo('second.test:8080', second.port)
        await clickAddressBarRetrying(chrome, 'http://second.test:8080/')
        check('the mirror puts the sessions back on the system\'s config', await waitFor(() => mainOutput(app).includes('system proxy: left to the system (environment, unsupported, sign-in)'), 60_000))
        const system = `PROXY 127.0.0.1:${String(proxy.port)}`
        const afterOrdinary = await answersFor(app, 'https://ordinary.test/')
        check(`every session kind follows the computer's own setting again (${JSON.stringify(afterOrdinary)})`, JSON.stringify(afterOrdinary) === JSON.stringify([system]))

        const plain = await visitReporting(app, chrome, ORDINARY, PLAIN_TITLE, 40_000)
        check(`an ordinary site opens as Chromium sends it, to the proxy that asked for the sign-in (${JSON.stringify(plain)})`, plain.result === 'page' && proxy.seen.includes(`GET ${ORDINARY}`))
        await clickAddressBarRetrying(chrome, `https://${NAME}/`)
        const sheet = await sheetOnceShown(app, 60_000, (text) => text.includes(SIGN_IN_SENTENCE))
        check(`the name shows the page that says the proxy needs a sign-in (${sheet.slice(0, 160)})`, sheet.includes(SIGN_IN_SENTENCE))
        check('and the proxy was still never asked about it', proxy.seen.every((line) => !line.includes('fixturens')))

        const system2 = await reportedMirror(app, chrome)
        report('bridge, environment proxy', { carried: detail, afterSignIn: system2.detail, proxySaw: proxy.seen.filter((line) => !line.includes('gvt1.com')), lines: system2.lines })
        check(`the report says the sessions follow the system after the sign-in, with the bridge's count of it (${JSON.stringify(system2.detail)})`,
          system2.detail?.state === 'system' && system2.detail.reason === 'sign-in' && system2.detail.config === 'system' && (system2.detail.bridge?.signIns ?? 0) >= 1)
        check('no native dialog on the way', (await noNativeDialogs(app)).length === 0)
        await second.close()
      } finally {
        if (running !== undefined) await closeElectronApp(running)
        await proxy.close()
        await site.close()
        await rig.close()
      }
    })
  }, TEST_TIMEOUT_MS)
})
