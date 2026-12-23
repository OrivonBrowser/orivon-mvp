// What the sheet says of a name's other records, from two real integration pages in the real shell. A name resolver declares a contract; another integration, which is not a resolver and
// so may hold the signing group of `ETH_0_1` (an install refuses it to a resolver, whose answers a tab loads), asks the person's wallet to sign the change of a record of a name through that
// contract. The call is read as the resolver declared it, and the sheet draws the cautious row on the name's other records in the box of the Crypto that read the call, which it names, because
// nothing knows whether they are kept. The same row for a call a site makes is read in `e2e-name-call-sheet.test.ts`.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-call-other-records.test.ts
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { describing, dispatcher, SIGNATURES } from '../../src/main/integrations/tests/name-call-world.js'
import { MAYBE_INHERITED_WORDS } from '../../src/packages/coin-lib/eth/decoders/name-calls.js'
import { PHRASE } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { confirmGone, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import type { ConfirmText } from '../support/confirm-support.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { selfSigned } from '../support/self-signed.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { stubNativeDialogs } from '../support/question-support.js'
import { bucketOf } from '../web3/score-provider-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { RECORD_SIGNER_ID, recordSignerFiles } from '../apps/integrations/record-signer/site.mjs'
import { seam } from './install-seam-support.js'
import { declaredChain, hashOf, operationFiles, PROVEN_BLOCK, setTextData, subject } from './name-call-support.js'
import { providerRows, startProvider } from './score-providers-support.js'
import type { Provider } from './score-providers-support.js'

const ANSWERING = 'record-answerer.eth'
const REGISTRY = `0x${'11'.repeat(20)}`
const PROVIDER = 'Fixture provider'
/** The resolver that answers for the namespace declares the contract; the integration that signs declares no contract and answers for no name system. */
const contract = describing({ code: dispatcher(SIGNATURES) }, { address: REGISTRY, namespace: '.answered' })
/** A call whose first four bytes no declaration names: it draws the unread sheet, and is made once so that the provider has been asked about the contract before the sheets under test. */
const UNDECLARED = `deadbeef${'00'.repeat(32)}`

let rig: Rig
let rpc: RunningEthRpcFixture
let provider: Provider
let app: ElectronApplication

const principalOf = (id: string): string => integrationPrincipal(`https://${ANSWERING}`, id) ?? ''

beforeAll(async () => {
  rpc = await startEthRpcFixture({ handle: declaredChain(new Map([[REGISTRY, { code: dispatcher(SIGNATURES) }]])) })
  const tls = selfSigned(mkdtempSync(join(tmpdir(), 'orivon-name-call-other-records-')), ['127.0.0.1'])
  provider = await startProvider(tls, PROVIDER, {}, operationFiles([REGISTRY], { [REGISTRY]: hashOf(contract) }))
  rig = await startRig({
    answerer: await withDeclaredTree(recordSignerFiles({ appId: 'record.answerer.example', namespaces: ['.answered'], title: 'Record answerer', contracts: [contract] }))
  }, {})
  app = await launchPhase(rig, {
    names: { [ANSWERING]: 'answerer' },
    owners: ownedByPublisher(ANSWERING),
    args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
    env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_RPC: rpc.url, ORIVON_TEST_ETH_PROVEN_BLOCK: PROVEN_BLOCK },
    seed: async (dir: string) => {
      mkdirSync(dir, { recursive: true })
      // The rig points the browser at a provider of its own; the one provider this spec's person uses is the installed one.
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: {} }))
      const profile = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
      for (const row of providerRows([provider], [PROVIDER])) expect(profile.install(row).ok).toBe(true)
    }
  })
  await stubNativeDialogs(app)
  const installed = await seam<{ outcome: string }>(app, 'install', `https://${ANSWERING}/`, ['fixturens', RECORD_SIGNER_ID])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  for (const id of ['fixturens', RECORD_SIGNER_ID]) {
    const started = await seam<{ ok: boolean }>(app, 'start', principalOf(id))
    expect(started.ok).toBe(true)
  }
}, 240_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
  await Promise.all([rig.close(), rpc.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

/** One call from the signing integration's page, the sheet it draws read as the person sees it, and then rejected: the page is answered `denied`. */
async function sheetFrom (data: string): Promise<ConfirmText> {
  const pending = seam<{ ok: boolean, code?: string }>(app, 'call', principalOf(RECORD_SIGNER_ID), 'signRecord', { to: REGISTRY, data })
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  await pressReject(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  expect(await pending).toEqual({ ok: false, code: 'denied' })
  return read
}

/** Makes the provider be asked about the contract before the sheets under test: a rating waits a bounded time for a provider it has not asked yet, which a busy machine can use up. */
async function warmed (): Promise<void> {
  const path = `/score/operation/${bucketOf(subject(REGISTRY))}.json`
  const times = (): number => provider.asked.filter((asked) => asked === path).length
  const seen = times()
  await sheetFrom(UNDECLARED)
  expect(await waitFor(() => times() > seen, 20_000), 'the provider was asked about the contract').toBe(true)
}

const SET = setTextData('alice', 'url', 'https://new.example')

it('[app:eth-0-1-sign-draws-the-cautious-words-for-a-names-other-records] draws the cautious words for the other records of a name that an integration which is not the resolver asks to change, in the box of the Crypto that read the call', async () => {
  await warmed()
  const sheet = await sheetFrom(SET)
  expect(sheet.headline).toMatch(/alice/)
  expect(sheet.readBy, 'the sheet says whose words the box holds').toContain('Read by Orivon Ethereum (as it names itself)')
  expect(sheet.payloadRows, 'the cautious words').toContain(`Other records: ${MAYBE_INHERITED_WORDS}`)
  expect(sheet.shellRows.some((row) => row.startsWith('Other records: '))).toBe(false)
}, 240_000)
