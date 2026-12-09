// An integration that declares `net.tcp.askConnect` is asked about one address its declaration does not cover, at the moment its page connects to it. A fixture node
// (test/apps/integrations/node-pages/btc/) declares `connect: ['*:*']`, which never covers a loopback or private address, and `askConnect: true`. Measured:
//   - a connect to a loopback server on a port nothing names raises the grant question, worded as any grant is (the address is named as this device's, a high risk that
//     asks for two presses) with the line that says the integration is asking while it runs; a pressed Deny refuses the connect `denied`, reaches nothing, and the same address
//     is not asked about again in this run;
//   - another address, answered Allow, is connected to: the page's connect succeeds and the server saw it, and a second connect to it asks nothing;
//   - the address that was allowed is held by the integration as one more pattern of its `tcp.connect` (the person's rows show and take it back as they do the rest): taking
//     the kind back ends it, the connect is refused `denied` and nothing is asked, because a kind switched off is not asked back on;
//   - an integration that does not declare `askConnect` is never asked: the same connect is refused `denied` and no question is drawn.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ask-connect.test.ts
import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { capabilityGrantId } from '../../src/main/integrations/capability-grant-id.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, answeringWith, questionGone, readQuestion, waitQuestion } from '../support/question-support.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { btcNodeSiteFiles } from '../apps/integrations/node-pages/btc-site.mjs'
import { seam } from './channel-support.js'

const SITE = 'btcnode.eth'
const ORIGIN = `https://${SITE}`
const PUBLISHER = `0x${'a1'.repeat(20)}`
const NODE = integrationPrincipal(ORIGIN, 'node') ?? ''
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS * 6 + 1_200_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Attempt { readonly ok: boolean, readonly code?: string }

/** A TCP server on loopback that counts the connections it accepted. */
async function startCounting (): Promise<{ readonly port: number, readonly accepted: () => number, close: () => Promise<void> }> {
  let count = 0
  const server: Server = createServer((socket) => { count += 1; socket.end() })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { port: (server.address() as AddressInfo).port, accepted: () => count, close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) } }
}

const attempt = async (app: ElectronApplication, port: number): Promise<Attempt> => await seam<Attempt>(app, 'call', NODE, 'probeNet', { kind: 'connect', host: '127.0.0.1', port })
/** Whether a connect was refused by the broker the way a site's is: `denied`, never another answer. */
const denied = (answer: Attempt): boolean => !answer.ok && answer.code === 'denied'

/** Installs the node from the site of `rig` on a fresh profile, closes the browser and hands back the profile for the launch that measures it. */
async function installOnFreshProfile (rig: Rig, appId: string): Promise<string> {
  const app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: PUBLISHER } })
  await devGrant(app, grantRequest(ORIGIN, manifestOf(appId, 'Bitcoin node site')))
  const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['node', 'resolver'])
  if (installed.outcome !== 'installed') throw new Error(`the node and the resolver were not installed: ${JSON.stringify(installed)}`)
  const profile = profileOf(app)
  await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
  return profile
}

it('[app:integration-asks-before-reaching-an-address-it-did-not-declare] an integration that declares askConnect is asked about one undeclared address at its connect, an allowed one is held as a pattern of its tcp.connect and ends with the kind, a refused one is not asked again, and one that does not declare it is never asked', async () => {
  // ---- 1. an integration that asks at use ----
  await runPhase('ask-connect', async (check) => {
    const denying = await startCounting()
    const allowing = await startCounting()
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: 'http://esplora.askconnect.test', capabilities: { net: { tcp: { connect: ['*:*'], askConnect: true } } } })) }, {})
    try {
      const profile = await installOnFreshProfile(rig, 'app.orivon.integrations.ask-connect')
      const app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: PUBLISHER }, reuse: profile })
      const started = await seam<{ ok: boolean }>(app, 'start', NODE)
      if (!started.ok) throw new Error(`the node did not start: ${JSON.stringify(started)}`)

      const refused = attempt(app, denying.port)
      const page = await waitQuestion(app)
      const said = await readQuestion(page)
      check(`the question names the address as this device's and says the integration is asking while it runs (${JSON.stringify(said)})`,
        said.message.includes('127.0.0.1') && said.warning && said.detail.includes('asking now, while it runs') && said.buttons.join() === 'Deny,Allow')
      check(`it is a high risk that asks for two presses (${said.doubleNote})`, said.doubleNote !== '' && said.risks.at(-1) !== '')
      await answerQuestion(app, 'Deny')
      const first = await refused
      check(`a pressed Deny refuses the connect denied and the server saw nothing (${JSON.stringify(first)})`, denied(first) && denying.accepted() === 0)
      const again = await attempt(app, denying.port)
      check(`the same address is not asked about again in this run (${JSON.stringify(again)})`, denied(again) && await questionGone(app) && denying.accepted() === 0)

      const allowed = await answeringWith(app, 'Allow', attempt(app, allowing.port))
      check(`another address, answered Allow, is connected to (${JSON.stringify(allowed)})`, allowed.ok && allowing.accepted() >= 1)
      const second = await attempt(app, allowing.port)
      check(`and the second connect asks nothing (${JSON.stringify(second)})`, second.ok && await questionGone(app))
      check('nothing else was added: the address that was refused is still refused, with no question', denied(await attempt(app, denying.port)) && await questionGone(app))

      // The rows take it back as they take back any kind: the whole of tcp.connect, the allowed address with it.
      await seam(app, 'setGrant', NODE, capabilityGrantId('tcp.connect'), false)
      const taken = await attempt(app, allowing.port)
      check(`with the kind taken back the allowed address is refused and not asked about (${JSON.stringify(taken)})`, denied(taken) && await questionGone(app))
      await seam(app, 'setGrant', NODE, capabilityGrantId('tcp.connect'), true)
      const regiven = await answeringWith(app, 'Deny', attempt(app, allowing.port))
      check(`the kind given back holds what the declaration names alone: the address is asked about again (${JSON.stringify(regiven)})`, denied(regiven))
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    } finally {
      await rig.close()
      await denying.close()
      await allowing.close()
    }
  })

  // ---- 2. an integration that does not declare it is never asked ----
  await runPhase('ask-connect-undeclared', async (check) => {
    const server = await startCounting()
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: 'http://esplora.askconnect.test', capabilities: { net: { tcp: { connect: ['*:*'] } } } })) }, {})
    try {
      const profile = await installOnFreshProfile(rig, 'app.orivon.integrations.ask-connect-undeclared')
      const app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: PUBLISHER }, reuse: profile })
      const started = await seam<{ ok: boolean }>(app, 'start', NODE)
      if (!started.ok) throw new Error(`the node did not start: ${JSON.stringify(started)}`)
      const answer = await attempt(app, server.port)
      check(`the same connect is refused denied, no question is drawn and the server saw nothing (${JSON.stringify(answer)})`, denied(answer) && await questionGone(app) && server.accepted() === 0)
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    } finally {
      await rig.close()
      await server.close()
    }
  })
}, TEST_TIMEOUT_MS)
