// What a peer connection does with a STUN server named under a top-level domain that an installed resolver replaced. The page's own name goes
// through the name front, but WebRTC asks the network service's socket manager to look its STUN server up and sends UDP to the address it finds,
// so the name front never sees the lookup. The check reads Chromium's own line for a lookup that failed (the names here exist nowhere, and the
// hermetic rules of the harness answer them), with a STUN name under a top-level domain on the engine path as the control and a STUN server given
// as this computer's own address as the check that UDP leaves at all. The result is a residual of the security model (T-TBD, "WebRTC"): this
// spec asserts it, so a build that closes it fails here and the row changes with it. The same page under `disable_non_proxied_udp`, the policy
// pages of a routed website have, looks nothing up and sends no UDP.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-path-webrtc.test.ts
import { createSocket } from 'node:dgram'
import type { Socket } from 'node:dgram'
import { mkdtempSync, rmSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, mainOutput } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { selfSigned } from '../support/self-signed.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startRecordServer } from '../web3/record-server-support.js'
import { gnomeProxy, launchWithoutDesktop, recordLoadFailures, report, carryContent, startLoggingProxy, visitReporting, waitForAnswer } from '../web3/system-proxy-support.js'
import { web2ResolverFiles } from '../apps/integrations/web2-resolver/site.mjs'

const LINUX = process.platform === 'linux'
const HOST = 'www.web2-fixture.com'
/** A STUN name under the group the resolver replaced (`.com`), and one under a top-level domain on the engine path (`.org`). */
const STUN_ON_PATH = 'stun.web2-fixture.com'
const STUN_CONTROL = 'stun.control-fixture.org'
const SETTLED = 'peer connections settled'
const SETTLED_CONFINED = 'confined peer connections settled'
const CONFINED = 'disable_non_proxied_udp'
const TEST_TIMEOUT_MS = DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 2 + 360_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/**
 * The address of this computer's own network, which a peer connection sends its STUN requests from: Chromium gathers on the interfaces that are
 * not loopback, so a counter on loopback is never written to. Loopback when the computer has none, which leaves the check on UDP at zero.
 */
const OWN_ADDRESS = Object.values(networkInterfaces()).flat().find((found) => found !== undefined && found.family === 'IPv4' && !found.internal)?.address ?? '127.0.0.1'

/** A UDP socket on this computer's own address that counts the datagrams it is sent. */
async function startCounter (): Promise<{ readonly port: number, readonly received: () => number, readonly close: () => void }> {
  let count = 0
  const socket: Socket = createSocket('udp4')
  socket.on('message', () => { count += 1 })
  await new Promise<void>((resolve) => { socket.bind(0, OWN_ADDRESS, resolve) })
  return { port: socket.address().port, received: () => count, close: () => { socket.close() } }
}

/**
 * A page that builds one peer connection per STUN server, starts gathering on each, and retitles itself once each has finished or ten seconds have
 * passed. A resolver rule gives a name an address and not a port, so each STUN URL carries the port of the socket that counts for it.
 */
const pageFor = (servers: readonly string[], settled: string): string => `<!doctype html><meta charset="utf-8"><title>peer connections starting</title><body>peers</body><script>
const gathered = {}
const gather = (stun) => new Promise((resolve) => {
  const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:' + stun }] })
  gathered[stun] = 0
  peer.createDataChannel('probe')
  peer.onicecandidate = (event) => { if (event.candidate) gathered[stun] += 1 }
  peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') resolve() }
  peer.createOffer().then((offer) => peer.setLocalDescription(offer)).catch(() => resolve())
  setTimeout(resolve, 10000)
})
Promise.all(${JSON.stringify(servers)}.map(gather)).then(() => { document.body.textContent = JSON.stringify(gathered); document.title = '${settled}' })
</script>`

it.skipIf(!LINUX)('a page on the integration path has its STUN name under the replaced top-level domain looked up by the network service as one on the engine path is, and disable_non_proxied_udp stops both', async () => {
  await runPhase('integration-path-webrtc', async (check) => {
    const scratch = mkdtempSync(join(tmpdir(), 'orivon-integration-webrtc-'))
    const tls = selfSigned(scratch, [HOST])
    const proxy = await startLoggingProxy()
    const literal = await startCounter()
    const stunServers = [`${STUN_ON_PATH}:3478`, `${STUN_CONTROL}:3478`, `${OWN_ADDRESS}:${String(literal.port)}`]
    const server = await startRecordServer({ files: { '/': pageFor(stunServers, SETTLED), '/confined': pageFor(stunServers, SETTLED_CONFINED) }, tls })
    const resolver = await withDeclaredTree(web2ResolverFiles({ title: 'Web2 names', namespaces: ['.com'], addresses: { [HOST]: '127.0.0.1' } }))
    const rig = await startRig({ resolver }, {})
    carryContent(proxy, rig.gateway)
    let running: ElectronApplication | undefined
    try {
      const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
      const app = await launchWithoutDesktop(async () => await launchPhase(rig, {
        names: { 'web2-com.eth': 'resolver' },
        owners: ownedByPublisher('web2-com.eth'),
        args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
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
      await listing.locator('.engine-sheet').getByRole('button', { name: 'Move above the built-in engine' }).click()
      check('the resolver is above Orivon for .com', await waitFor(async () => JSON.stringify(await namesUnder(listing, 'Names ending .com')) === JSON.stringify(['Web2 names', 'Orivon']), 30_000))
      await waitForAnswer(app, `https://${HOST}/`, new RegExp(`^PROXY 127\\.0\\.0\\.1:(?!${String(proxy.port)}$)\\d+$`), 45_000)

      /** How many times the network service said it could not resolve `name` for a peer connection: Chromium's own line, which a lookup that was made leaves. */
      const lookups = (name: string): number => mainOutput(app).split('\n').filter((line) => line.includes('p2p/socket_manager') && line.includes(`resolve address for ${name}.`)).length
      const visit = await visitReporting(app, chrome, `https://${HOST}/`, SETTLED, 60_000)
      await new Promise((resolve) => { setTimeout(resolve, 2_000) })
      const open = { onPath: lookups(STUN_ON_PATH), control: lookups(STUN_CONTROL), udp: literal.received() }
      report('webrtc', { visit, ownAddress: OWN_ADDRESS, ...open })
      check(`the page opened from the fixture server and its peer connections settled (${JSON.stringify(visit)})`, visit.result === 'page')
      check(`the page's peer connections send STUN over UDP: a STUN server given as this computer's address is written to (${String(open.udp)} datagrams)`, open.udp > 0)
      check(`the control: the network service looked up the STUN name under a top-level domain on the engine path (${String(open.control)} lookups)`, open.control > 0)
      check(`the STUN name under the top-level domain on the integration path was looked up by the network service in the same way (${String(open.onPath)} lookups)`, open.onPath > 0)

      // The policy relayed pages have, put on the page before it asks.
      await app.evaluate(({ webContents }, policy) => { for (const contents of webContents.getAllWebContents()) contents.setWebRTCIPHandlingPolicy(policy as 'disable_non_proxied_udp') }, CONFINED)
      const confined = await visitReporting(app, chrome, `https://${HOST}/confined`, SETTLED_CONFINED, 60_000)
      await new Promise((resolve) => { setTimeout(resolve, 2_000) })
      const after = { onPath: lookups(STUN_ON_PATH) - open.onPath, control: lookups(STUN_CONTROL) - open.control, udp: literal.received() - open.udp }
      report('webrtc confined', { confined, ...after })
      check(`the confined page opened and its peer connections settled (${JSON.stringify(confined)})`, confined.result === 'page')
      check(`with ${CONFINED} the page's peer connections look up no STUN name and send no UDP (${JSON.stringify(after)})`, after.onPath === 0 && after.control === 0 && after.udp === 0)
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
      running = undefined
    } finally {
      if (running !== undefined) await closeElectronApp(running).catch(() => {})
      await rig.close()
      await proxy.close()
      await server.close()
      literal.close()
      rmSync(scratch, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
