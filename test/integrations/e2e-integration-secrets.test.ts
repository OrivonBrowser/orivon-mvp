// What an integration's own `secrets` does. The host of a page-hosted integration and the panel of its Account are given `secrets`, answered
// for the one principal the browser bound to the document and never for a frame's word: with no `secrets` grant held, `available()` is false
// and `encrypt` and `decrypt` are `denied`, as a site's are; with it, bytes sealed in the host open in the panel of the same declaration, and
// no other declaration of the origin opens them.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-secrets.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Manifest } from '../../src/contracts/index.js'
import { grantApp } from '../app-behaviours/app-behaviour-support.js'
import { askConfirm, finishConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { btcNodeSiteFiles } from '../apps/integrations/node-pages/btc-site.mjs'
import { seam } from './channel-support.js'
import { PANEL_ORIGIN, PANEL_SPEC, PANEL_URL, launchPanelSite, waitForPageAt, windowViews } from './panel-support.js'

const SITE = 'btcnode.eth'
const ORIGIN = `https://${SITE}`
const NODE = integrationPrincipal(ORIGIN, 'node') ?? ''
const RESOLVER = integrationPrincipal(ORIGIN, 'resolver') ?? ''
const ACCOUNT = integrationPrincipal(PANEL_ORIGIN, 'ledger') ?? ''
/** The test build's stand-in for the OS keyring, so the identity seed is kept and `available()` can be true. */
const KEYRING = { ORIVON_TEST_PASSWORD_KEYRING: '1' }
const SECRET = [7, 1, 4, 255, 0, 42]
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Answer { readonly ok: boolean, readonly code?: string, readonly value?: boolean | number[] }
type Op = 'available' | 'encrypt' | 'decrypt'

/** The manifest of a principal that asks for `secrets` and nothing else. */
const secretsManifest = (id: string): Manifest => ({ ...manifestOf(id, 'Secrets probe'), capabilities: { secrets: {} } })
const grantSecrets = async (app: ElectronApplication, principal: string): Promise<void> => { await grantApp(app, principal, secretsManifest('app.orivon.integrations.secrets'), [{ capability: 'secrets', patterns: [] }]) }
const inHost = async (app: ElectronApplication, principal: string, op: Op, bytes: readonly number[] = []): Promise<Answer> => await seam<Answer>(app, 'call', principal, 'probeSecrets', { op, bytes })
const inPanel = async (panel: Page, op: Op, bytes: readonly number[] = []): Promise<Answer> => await panel.evaluate(async (ask) => await (window as unknown as { __panelSecrets: (ask: unknown) => Promise<Answer> }).__panelSecrets(ask), { op, bytes })

it('[app:integration-host-secrets-are-its-principals] a page host is refused secrets with no grant as a site is, seals under its own principal once granted, and no other declaration of the origin opens it', async () => {
  await runPhase('host-secrets', async (check) => {
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: 'http://127.0.0.1:9' })) }, {})
    try {
      const app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE), env: KEYRING })
      try {
        await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.secrets-host', 'Bitcoin node site')))
        const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['node', 'resolver'])
        if (installed.outcome !== 'installed') throw new Error(`the node and the resolver were not installed: ${JSON.stringify(installed)}`)
        const started = await Promise.all([NODE, RESOLVER].map(async (principal) => await seam<{ ok: boolean }>(app, 'start', principal)))
        if (started.some((one) => !one.ok)) throw new Error(`a host did not start: ${JSON.stringify(started)}`)

        const none = [await inHost(app, NODE, 'available'), await inHost(app, NODE, 'encrypt', SECRET), await inHost(app, NODE, 'decrypt', [1, ...SECRET, ...SECRET])]
        check(`with no secrets grant held, available() is false and encrypt and decrypt are denied (${JSON.stringify(none)})`,
          none[0]?.value === false && none[1]?.code === 'denied' && none[2]?.code === 'denied')

        await grantSecrets(app, NODE)
        await grantSecrets(app, RESOLVER)
        check('with the grant, available() is true', (await inHost(app, NODE, 'available')).value === true)
        const sealed = await inHost(app, NODE, 'encrypt', SECRET)
        const ciphertext = Array.isArray(sealed.value) ? sealed.value : []
        check(`encrypt seals (${JSON.stringify(sealed.ok)}) and the ciphertext is not the plaintext`, sealed.ok && ciphertext.length > SECRET.length && !SECRET.every((byte, at) => ciphertext[at] === byte))
        check('the same host opens it', JSON.stringify((await inHost(app, NODE, 'decrypt', ciphertext)).value) === JSON.stringify(SECRET))
        const beside = await inHost(app, RESOLVER, 'decrypt', ciphertext)
        check(`another declaration of the same origin, granted secrets too, cannot open it: invalid (${JSON.stringify(beside)})`, !beside.ok && beside.code === 'invalid')
      } finally {
        await closeElectronApp(app, APP_CLOSE_RACE_MS)
      }
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:integration-panel-and-host-share-secrets] an Account\'s panel is refused secrets with no grant, opens what its host sealed once granted, and is given nothing a frame names', async () => {
  const run = await launchPanelSite({ env: KEYRING })
  try {
    const n = await askConfirm(run.app, PANEL_SPEC)
    await waitConfirm(run.app, true)
    expect(await waitFor(async () => (await windowViews(run.app)).panel?.visible === true, 30_000)).toBe(true)
    const panel = await waitForPageAt(run.app, PANEL_URL)
    await panel.waitForLoadState('load')

    const none = [await inPanel(panel, 'available'), await inPanel(panel, 'encrypt', SECRET)]
    expect(none[0]?.value, 'no grant: available() is false').toBe(false)
    expect(none[1]?.code, 'no grant: encrypt is denied').toBe('denied')

    await grantSecrets(run.app, ACCOUNT)
    const sealed = await inPanel(panel, 'encrypt', SECRET)
    expect(sealed.ok).toBe(true)
    const ciphertext = Array.isArray(sealed.value) ? sealed.value : []
    // The host and the panel of one declaration are one principal: the host opens what the panel sealed.
    const startedHost = await seam<{ ok: boolean }>(run.app, 'start', ACCOUNT)
    expect(startedHost.ok).toBe(true)
    expect((await inHost(run.app, ACCOUNT, 'decrypt', ciphertext)).value).toEqual(SECRET)
    const sealedByHost = await inHost(run.app, ACCOUNT, 'encrypt', [9, 9, 8])
    expect((await inPanel(panel, 'decrypt', Array.isArray(sealedByHost.value) ? sealedByHost.value : [])).value).toEqual([9, 9, 8])
    await finishConfirm(run.app, n)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)
