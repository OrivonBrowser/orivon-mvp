// The install question asks each capability kind a declaration lists, and an update asks again for more. A page node declares `tcp.connect`,
// `secrets` and `tcp.listen.local` over a port range: the question draws one required row for each, in the words a site is asked in, and the node
// is served what it accepted (a listener inside the range) and refused the rest. Nothing is held before the person presses Add: a cancelled
// question leaves no host to start. An update to a wider range asks again, the node keeps the old range until it is accepted, and holds the
// wider one after.
//
// Not covered here: a narrower declaration that applies without a question moves with the site's next load, not with the standing look this
// spec calls (`update-apply-capabilities.test.ts` holds it), and `tcp.connect` is read by the egress path until the step that deletes it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-install-asks-capabilities.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { offerCapability } from '../../src/main/consent/capability-row.js'
import { principalManifest } from '../../src/main/integrations/principal-manifest.js'
import type { CapabilityKind, Integration } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { btcNodeSiteFiles } from '../apps/integrations/node-pages/btc-site.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { seam } from './channel-support.js'

const SITE = 'btcnode.eth'
const ORIGIN = `https://${SITE}`
const NODE = integrationPrincipal(ORIGIN, 'node') ?? ''
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 3 + 300_000

const declared = (range: string) => ({ secrets: {}, net: { tcp: { connect: ['127.0.0.1:9'], listen: { local: [range] } } } })
const FIRST = declared('18080-18090')
const WIDER = declared('18080-18095')

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Attempt { readonly ok: boolean, readonly code?: string }
interface Hook { readonly outcomes: Array<{ outcome: string }>, readonly updated: Array<{ outcome: string }> }

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], updated: [...hook.updated] } as Hook
  })
}

async function call (app: ElectronApplication, name: 'install' | 'update', ...argument: unknown[]): Promise<void> {
  await app.evaluate((_, [method, values]) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall: Record<string, (...rest: unknown[]) => void> }).__orivonDevIntegrationInstall
    hook[method as string]!(...(values as unknown[]))
  }, [name, argument] as const)
}

/** What a site is asked for `kind` over `capabilities`: the words the row of the install question must carry. */
function wordsOf (capabilities: Record<string, unknown>, kind: CapabilityKind): string | undefined {
  const declaration = { type: 'network-node', id: 'node', name: 'Bitcoin node', codes: [], capabilities } as unknown as Integration
  return offerCapability(principalManifest(declaration, '1.0.0'), kind)?.message
}

const listen = async (app: ElectronApplication, port: number): Promise<Attempt> => await seam<Attempt>(app, 'call', NODE, 'probeBind', { kind: 'listen', port, scope: 'local' })

it('[install-asks-each-declared-capability] a node that declares tcp.connect, secrets and tcp.listen.local gets one required row each in a site\'s words, is served what it accepted and refused the rest, and an update to a wider range asks again and holds the old range until it is accepted', async () => {
  await runPhase('install-asks-capabilities', async (check) => {
    const first = await withDeclaredTree(btcNodeSiteFiles({ esplora: 'http://127.0.0.1:9', capabilities: FIRST }))
    const second = await withDeclaredTree(btcNodeSiteFiles({ esplora: 'http://127.0.0.1:9', version: '1.1.0', capabilities: WIDER }))
    const rig = await startRig({ v1: first, v2: second }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE) })
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // Before the person says yes there is nothing to serve: a question that is cancelled leaves no integration and no host.
      await call(app, 'install', `${ORIGIN}/`, ['node'])
      const asking = await waitQuestion(app, 120_000)
      await asking.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(asking)
      for (const kind of ['tcp.connect', 'secrets', 'tcp.listen.local'] as const) {
        const words = wordsOf(FIRST, kind)
        check(`the question draws the row of ${kind} in a site's words (${String(words)})`, words !== undefined && asked.choices.filter((choice) => choice === words).length === 1)
      }
      await answerQuestion(app, 'Cancel')
      expect(await waitFor(async () => (await hookState(app!)).outcomes.length === 1, 90_000)).toBe(true)
      check('a cancelled question adds nothing', (await hookState(app)).outcomes[0]?.outcome === 'cancelled')
      check('and there is no host to start', !(await seam<{ ok: boolean }>(app, 'start', NODE)).ok)

      await call(app, 'install', `${ORIGIN}/`, ['node'])
      await waitQuestion(app, 120_000)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await hookState(app!)).outcomes.length === 2, 90_000)).toBe(true)
      check('adding it installs the node', (await hookState(app)).outcomes[1]?.outcome === 'installed')
      const started = await seam<{ ok: boolean }>(app, 'start', NODE)
      if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
      const inside = await listen(app, 18085)
      check(`it listens inside the range it accepted (${JSON.stringify(inside)})`, inside.ok)
      const beyond = await listen(app, 18093)
      check(`and is refused a port past it (${JSON.stringify(beyond)})`, !beyond.ok && beyond.code === 'denied')
      await closeElectron(app, { keepProfile: true })
      app = undefined

      app = await launchPhase(rig, { names: { [SITE]: 'v2' }, owners: ownedByPublisher(SITE), reuse: userData })
      await stubNativeDialogs(app)
      const held = await seam<{ ok: boolean }>(app, 'start', NODE)
      if (!held.ok) throw new Error(`the host did not start after the restart: ${JSON.stringify(held)}`)
      const kept = await listen(app, 18093)
      check(`a restart brings back the range it accepted and no more, whatever the site declares now (${JSON.stringify(kept)})`, !kept.ok && kept.code === 'denied')
      await call(app, 'update', ORIGIN)
      const again = await waitQuestion(app, 120_000)
      await again.waitForSelector('.q:not(.arming)')
      const update = await readQuestion(again)
      const widerWords = wordsOf(WIDER, 'tcp.listen.local')
      check(`the update asks again for the wider range, in a site's words (${JSON.stringify(update.choices)})`, update.title.startsWith('Update ') && widerWords !== undefined && update.choices.includes(widerWords))
      check('and asks nothing about the kinds that did not widen', update.choices.length === 1)
      const still = await listen(app, 18093)
      check(`until it is answered the node holds the old range (${JSON.stringify(still)})`, !still.ok && still.code === 'denied')
      await answerQuestion(app, 'Update')
      expect(await waitFor(async () => (await hookState(app!)).updated.length === 1, 120_000)).toBe(true)
      check('the update moved the node', (await hookState(app)).updated[0]?.outcome === 'updated')
      const restarted = await seam<{ ok: boolean }>(app, 'start', NODE)
      if (!restarted.ok) throw new Error(`the host did not start after the update: ${JSON.stringify(restarted)}`)
      const wider = await listen(app, 18093)
      check(`after it, the node holds the wider range (${JSON.stringify(wider)})`, wider.ok)
      check('and no question follows', await questionGone(app))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
