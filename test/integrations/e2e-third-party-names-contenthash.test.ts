// A name resolver for a registry on a chain hands over the contenthash it read as the chain stores it: a `contentHash` record whose value is
// `0x` and the bytes of an EIP-1577 contenthash, with no decoder of its own. A name under its namespace opens from the content those bytes name, and
// a `contentHash` that is not such bytes (an empty `0x`, an `ipfs://` text) is no record, so the name does not open from it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-names-contenthash.test.ts
import { afterAll, expect, it } from 'vitest'
import { bytesToHex } from 'viem'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shellTabViews } from '../support/e2e-helpers.js'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { launchPhase, startRig, ownedByPublisher } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { writeContenthash } from '../../src/standards/record-writing.js'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
const PAGE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>hex contenthash fixture</title><body>opened from the contenthash the chain stores</body>' }
/** What the tab says of a resolver whose answer held a record and no usable one. */
const UNUSABLE = 'answered something Orivon cannot use'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 360_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function installOutcomes (app: ElectronApplication): Promise<Array<{ outcome: string }>> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: { outcomes: Array<{ outcome: string }> } }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return [...hook.outcomes]
  })
}

/** The content identifier the fixture gateway gives `PAGE`: the same for the same files, so the resolver's table can name it before the rig that serves both exists. */
async function pageIdentifier (): Promise<string> {
  const probe = await startFixtureGateway({ page: PAGE }, {})
  try {
    return probe.roots['page']!
  } finally {
    await probe.close()
  }
}

/** The contenthash of `address` as ENS's `contenthash(bytes32)` returns it. */
function hexOf (address: string): string {
  const encoded = writeContenthash(address, ['ipfs', 'bzz'])
  if (!encoded.ok) throw new Error(`${address} has no contenthash`)
  return bytesToHex(encoded.bytes)
}

it('[app:integration-name-resolver-hex-contenthash-loads-site] a name whose resolver answers a contentHash record of the bytes the chain stores opens from the content they name, and a contentHash that is no such bytes opens nothing', async () => {
  await runPhase('third-party-names-contenthash', async (check) => {
    const cid = await pageIdentifier()
    const resolver = await withDeclaredTree(fixturensResolverFiles({
      names: {
        'hex.fixturens': { ownerDefault: null, records: [{ type: 'contentHash', value: hexOf(`ipfs://${cid}`) }] },
        'text.fixturens': { ownerDefault: null, records: [{ type: 'contentHash', value: `ipfs://${cid}` }] },
        'empty.fixturens': { ownerDefault: null, records: [{ type: 'contentHash', value: '0x' }] }
      }
    }))
    const rig = await startRig({ resolver, page: PAGE }, {})
    try {
      check('the rig serves the page at the identifier the resolver names', rig.gateway.roots['page'] === cid)
      const app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, owners: ownedByPublisher(SITE) })
      await stubNativeDialogs(app)
      await app.evaluate((_, url) => {
        (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
      }, `${ORIGIN}/`)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      check('the resolver is added', await waitFor(async () => (await installOutcomes(app)).some((outcome) => outcome.outcome === 'installed'), 90_000))

      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, 'https://hex.fixturens/')
      const opened = await waitForTab(chrome, { title: 'hex contenthash fixture' }, 60_000)
      check(`the name opens (${JSON.stringify(opened.info)})`, opened.ok)
      const [view] = await shellTabViews(app, chrome)
      const body = view === undefined ? '' : await evaluateRetrying(view, () => document.body.innerText)
      check(`the page the contenthash names opens (${body})`, body.includes('opened from the contenthash the chain stores'))

      // An ipfs:// text in a contentHash record is no record and an empty one is none: the resolver answered something Orivon cannot use, and the tab says so.
      for (const name of ['text.fixturens', 'empty.fixturens']) {
        await clickAddressBarRetrying(chrome, `https://${name}/`)
        const told = await waitFor(async () => {
          const [current] = await shellTabViews(app, chrome)
          return current !== undefined && (await current.evaluate(() => document.body.innerText).catch(() => '')).includes(UNUSABLE)
        }, 60_000)
        check(`${name} is answered as something Orivon cannot use, and the page does not open`, told)
      }
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
