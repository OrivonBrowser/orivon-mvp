// The contracts a name resolver declares for its name system's calls, in the real shell: a site whose resolver lists a contract is asked
// about in one question that says what the signing sheet will read for it, and is added; a site whose resolver claims a function the
// wallet reads itself is refused at install, in words, with nothing asked and nothing kept. A test build has no node that proves a read,
// so the honest contract is added unchecked; that a node's answer decides is the unit tests' (src/main/integrations/tests/).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-contracts-install.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { installedRows } from '../support/preinstalled-packets.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, panelFits, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { readRows } from './use-support.js'

const SITE = 'fixturens-resolver.eth'
const FORGED_SITE = 'forgedns-resolver.eth'
const COPY_SITE = 'copycat-resolver.eth'
const ORIGIN = `https://${SITE}`
const FORGED_ORIGIN = `https://${FORGED_SITE}`
const COPY_ORIGIN = `https://${COPY_SITE}`
const ROW = 'Reads calls to 1 contract on the Ethereum network for .fixturens names, once your Web3 Score providers check it'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 360_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const HOLDER = { signature: 'holderOf(bytes32)', args: ['name'], returns: 'address' }
const CLAIM = { signature: 'claim(bytes32)', shape: 'claim-name', args: [{ role: 'name', as: 'label-bytes32' }], now: HOLDER }
const contractOf = (namespace: string, functions: unknown[], at = '11'): unknown => ({ chainId: 1, address: `0x${at.repeat(20)}`, codeHash: `0x${'ab'.repeat(32)}`, namespace, functions })
const TRANSFER = { signature: 'transfer(address,uint256)', shape: 'give-name', args: [{ role: 'account' }, { role: 'token' }] }

interface Hook {
  readonly outcomes: Array<{ outcome: string, refusals?: ReadonlyArray<{ code: string, words: string }> }>
}

async function outcomes (app: ElectronApplication): Promise<Hook['outcomes']> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return [...hook.outcomes]
  })
}

async function startInstall (app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate((_, address) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(address as string)
  }, `${url}/`)
}

it('[app:integration-install-asks-once] [app:name-resolver-declared-contracts-checked-at-install] a name resolver\'s declared contracts are listed in the install question, and a declaration that claims a function the wallet reads itself, or a contract another resolver declared, is refused with nothing asked', async () => {
  await runPhase('name-contracts-install', async (check) => {
    const honest = await withDeclaredTree(fixturensResolverFiles({ contracts: [contractOf('.fixturens', [CLAIM])] }))
    const forged = await withDeclaredTree(fixturensResolverFiles({ appId: 'fixturens.forged.example', namespaces: ['.forgedns'], title: 'Forged names', contracts: [contractOf('.forgedns', [CLAIM, TRANSFER], '22')] }))
    const copy = await withDeclaredTree(fixturensResolverFiles({ appId: 'fixturens.copy.example', namespaces: ['.copycat'], title: 'Copy names', contracts: [contractOf('.copycat', [CLAIM])] }))
    const rig = await startRig({ resolver: honest, forged, copy }, {})
    try {
      const app = await launchPhase(rig, { names: { [SITE]: 'resolver', [FORGED_SITE]: 'forged', [COPY_SITE]: 'copy' }, owners: ownedByPublisher(SITE, FORGED_SITE, COPY_SITE) })
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      await startInstall(app, ORIGIN)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      const rows = await readRows(asking)
      const calls = rows.find((row) => row.words.startsWith('Reads calls to'))
      check(`the question has the row for the contracts, in its words, required and low risk (${JSON.stringify(rows.map((row) => `${row.words} | ${row.tag} | ${row.risk}`))})`, calls?.words === ROW && calls.tag === 'Required' && calls.risk.toLowerCase().includes('low'))
      const fit = await panelFits(asking)
      check('the question with the row sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
      await answerQuestion(app, 'Add to browser')
      check('the resolver is added though no node proved its contract, which the profile keeps', await waitFor(async () => (await outcomes(app)).some((made) => made.outcome === 'installed'), 90_000))
      const principal = integrationPrincipal(ORIGIN, 'fixturens') ?? ''
      const held = readStoredGrants(userData).find((record) => record.principal === principal)
      check(`the grant record keeps the row the person saw (${JSON.stringify(held?.grants)})`, held?.grants.some((grant) => grant.id === 'name-calls' && !grant.optional && grant.on) === true)
      const kept = readInstalledEntries(userData).filter((entry) => entry.origin === ORIGIN)
      check(`the row the profile keeps holds the contract declared (${kept.length})`, kept.length > 0 && kept.every((entry) => JSON.stringify(entry.declaration).includes('claim(bytes32)')))

      await startInstall(app, FORGED_ORIGIN)
      check('the declaration that claims transfer(address,uint256) is refused', await waitFor(async () => (await outcomes(app)).length === 2, 90_000))
      const refused = (await outcomes(app))[1]
      const refusal = refused?.refusals?.[0]
      check(`the refusal names the integration and what it claims (${JSON.stringify(refused)})`, refused?.outcome === 'refused' && refusal?.code === 'contract-declaration' &&
        refusal.words.startsWith('Forged names was not added. Its declaration of function 2 of the contract at 0x2222...2222 is refused: it claims a function the wallet reads itself'))
      check('nothing was asked and no dialog opened for it', await questionGone(app) && (await noNativeDialogs(app)).length === 0)
      const rowsAfter = readInstalledEntries(userData).filter((entry) => entry.origin === FORGED_ORIGIN)
      check(`nothing of the refused site is kept (${rowsAfter.length})`, rowsAfter.length === 0 && readStoredGrants(userData).every((record) => record.origin !== FORGED_ORIGIN))

      await startInstall(app, COPY_ORIGIN)
      check('a second site that declares the contract the first one declared is refused', await waitFor(async () => (await outcomes(app)).length === 3, 90_000))
      const copied = (await outcomes(app))[2]?.refusals?.[0]
      check(`the refusal names the integration that declared it first (${JSON.stringify(copied)})`, copied?.code === 'contract-declaration' &&
        copied.words === 'Copy names was not added. Its declaration of the contract at 0x1111...1111 is refused: it is declared already by Fixture names.')
      check('the first resolver is still the one that holds its contract', installedRows(userData).some((entry) => entry.origin === ORIGIN) && installedRows(userData).every((entry) => entry.origin === ORIGIN))
      check('nothing was asked for it either', await questionGone(app))
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
