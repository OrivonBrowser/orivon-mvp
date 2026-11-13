// A page whose name an installed resolver answered with an address (the integration path) builds a peer connection whose STUN server is named
// under a top-level domain of the same group. WebRTC asks the network service, not the name front, to look the STUN name up and sends UDP to the
// address it finds, so the lookup would leave by the computer's resolver. Each STUN name is mapped by a resolver rule to a UDP socket of this spec:
// a datagram there means Chromium looked the name up and sent to it. The control is a STUN name under a top-level domain on the engine path,
// which Chromium looks up as it always does, so a count of zero for the integration-path name means something.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-path-webrtc.test.ts
import { createSocket } from 'node:dgram'
import type { Socket } from 'node:dgram'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, mainOutput } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { selfSigned } from '../support/self-signed.js'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startRecordServer } from '../web3/record-server-support.js'
import { gnomeProxy, launchWithoutDesktop, recordLoadFailures, report, startLoggingProxy, visitReporting, waitForAnswer } from '../web3/system-proxy-support.js'
import { web2ResolverFiles } from '../apps/integrations/web2-resolver/site.mjs'

const LINUX = process.platform === 'linux'
const HOST = 'www.web2-fixture.com'
/** A STUN name under the group the resolver replaced (`.com`), and one under a top-level domain Chromium keeps (`.org`). */
const STUN_ON_PATH = 'stun.web2-fixture.com'
const STUN_CONTROL = 'stun.control-fixture.org'
const SETTLED = 'peer connections settled'
const TEST_TIMEOUT_MS = DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 2 + 360_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A UDP socket on this computer that counts the datagrams it is sent. */
async function startCounter (): Promise<{ readonly port: number, readonly received: () => number, readonly close: () => void }> {
  let count = 0
  const socket: Socket = createSocket('udp4')
  socket.on('message', () => { count += 1 })
  await new Promise<void>((resolve) => { socket.bind(0, '127.0.0.1', resolve) })
  return { port: socket.address().port, received: () => count, close: () => { socket.close() } }
}

/** A page that builds one peer connection per STUN server, starts gathering on each, and retitles itself once each has finished or ten seconds have passed. */
const PAGE = `<!doctype html><meta charset="utf-8"><title>peer connections starting</title><body>peers</body><script>
const gather = (stun) => new Promise((resolve) => {
  const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:' + stun + ':3478' }] })
  peer.createDataChannel('probe')
  peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') resolve() }
  peer.createOffer().then((offer) => peer.setLocalDescription(offer)).catch(() => resolve())
  setTimeout(resolve, 10000)
})
Promise.all([gather('${STUN_ON_PATH}'), gather('${STUN_CONTROL}')]).then(() => { document.title = '${SETTLED}' })
</script>`

it.skipIf(!LINUX)('a page on the integration path cannot make Chromium look up a STUN name under the replaced top-level domain, while a name on the engine path is looked up as ever', async () => {
  await runPhase('integration-path-webrtc', async (check) => {
    const scratch = mkdtempSync(join(tmpdir(), 'orivon-integration-webrtc-'))
    const tls = selfSigned(scratch, [HOST])
    const server = await startRecordServer({ files: { '/': PAGE }, tls })
    const proxy = await startLoggingProxy()
    const onPath = await startCounter()
    const control = await startCounter()
    const resolver = await withDeclaredTree(web2ResolverFiles({ title: 'Web2 names', namespaces: ['.com'], addresses: { [HOST]: '127.0.0.1' } }))
    const rig = await startRig({ resolver }, {})
    let running: ElectronApplication | undefined
    try {
      const rules = `--host-resolver-rules=MAP ${STUN_ON_PATH} 127.0.0.1:${String(onPath.port)}, MAP ${STUN_CONTROL} 127.0.0.1:${String(control.port)}, ${HERMETIC_RESOLVER.replace('--host-resolver-rules=', '')}`
      const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
      const app = await launchWithoutDesktop(async () => await launchPhase(rig, {
        names: { 'web2-com.eth': 'resolver' },
        args: [rules, `--ignore-certificate-errors-spki-list=${tls.spki}`],
        env: { ...desktop.env, ORIVON_TEST_NAME_FRONT_LOOPBACK: '1', ORIVON_TEST_NAME_FRONT_LOOPBACK_PORT: new URL(server.url).port }
      }))
      running = app
      await recordLoadFailures(app)
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      check('the mirror took the computer\'s setting', await waitFor(() => mainOutput(app).includes('system proxy: copied (gnome, manual, copied)'), 90_000))
      await app.evaluate((_, url) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string) }, 'https://web2-com.eth/')
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      check('the resolver was installed', await waitFor(async () => await app.evaluate(() => ((globalThis as unknown as { __orivonDevIntegrationInstall?: { outcomes: Array<{ outcome: string }> } }).__orivonDevIntegrationInstall?.outcomes ?? []).some((outcome) => outcome.outcome === 'installed')), 90_000))

      const listing = await openIntegrations(app, chrome, '/type/name-resolution')
      const row = listing.locator('section.group', { has: listing.locator('h3.group-head', { hasText: 'Names ending .com' }) }).locator('.irow', { hasText: 'Web2 names' })
      await row.locator('.drag-grip').focus()
      await listing.keyboard.press('Alt+ArrowUp')
      await listing.locator('.engine-sheet').waitFor({ state: 'visible' })
      await listing.locator('.engine-sheet').getByRole('button', { name: 'Move above Chromium' }).click()
      check('the resolver is above Chromium for .com', await waitFor(async () => JSON.stringify(await namesUnder(listing, 'Names ending .com')) === JSON.stringify(['Web2 names', 'Chromium']), 30_000))
      await waitForAnswer(app, `https://${HOST}/`, new RegExp(`^PROXY 127\\.0\\.0\\.1:(?!${String(proxy.port)}$)\\d+$`), 45_000)

      const visit = await visitReporting(app, chrome, `https://${HOST}/`, SETTLED, 60_000)
      await new Promise((resolve) => { setTimeout(resolve, 2_000) })
      report('webrtc', { visit, onPath: onPath.received(), control: control.received() })
      check(`the page opened from the fixture server and its peer connections settled (${JSON.stringify(visit)})`, visit.result === 'page')
      check(`the control: Chromium looked up the STUN name on its own path and sent to it (${String(control.received())} datagrams)`, control.received() > 0)
      check(`no datagram reached the STUN name under the replaced top-level domain (${String(onPath.received())} datagrams)`, onPath.received() === 0)
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
      running = undefined
    } finally {
      if (running !== undefined) await closeElectronApp(running).catch(() => {})
      await rig.close()
      await proxy.close()
      await server.close()
      onPath.close()
      control.close()
      rmSync(scratch, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
