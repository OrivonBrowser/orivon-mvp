// The revocation list, read from the Orivon name it is published at: the name holds the content id of the list, or an IPNS key whose
// signed record names it. A list read by what came with the browser is taken, and turns off the integration it names; a list whose key
// only an added source could read is left out, and the integration stays on.
// The name is a fixture, the gateways row is a plain gateway on loopback, and the added source is a TLS gateway on loopback.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-revocation-by-name.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { serializeRevocations } from '../../src/integrations/revocations.js'
import { REVOCATION_ADDRESS } from '../../src/main/integrations/revocation-feed.js'
import { CODE, MINE, SITE, installedRow, openIntegrations, seedInstalled } from '../support/integrations-page-support.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const NAME = new URL(REVOCATION_ADDRESS).hostname
const REASON = 'It sent addresses away.'
const OFF = `Turned off by Orivon: ${REASON}`
/** What main says of a list it read and did not take: nobody proved who publishes it, or what was read names no reader the browser can hold to that. */
const LEFT_OUT = /the revocation list (?:fetched was left out|could not be fetched: Error: \S+ was not mounted from a contenthash)/
const ANSWER_TIMEOUT_MS = 90_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** A list of today that turns off everything `SITE` offers, as the file the name leads to. */
const listFiles = (): Record<string, string> => ({ 'revocations.json': serializeRevocations({ issued: Date.now() - 3_600_000, entries: [{ kind: 'origin', value: SITE, reason: REASON }] }) })

const wordsOf = async (page: Page): Promise<string[]> => await page.locator('.health-card .card-words').allTextContents()

interface Run {
  readonly contenthash: string
  readonly gateways: { readonly url: string }
  readonly installed?: readonly Integration[]
  readonly args?: string[]
}

/** The browser with `MINE` installed, asking the fixed name for the list. */
async function launch (run: Run, gatewayEnv: Record<string, string>): Promise<{ app: ElectronApplication, chrome: Page }> {
  return await launchShell({
    seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(MINE, CODE), ...(run.installed ?? []).map((each) => installedRow(each, 'ipfs'))]) },
    ...(run.args === undefined ? {} : { args: run.args }),
    env: {
      ORIVON_TEST_REVOCATIONS_URL: REVOCATION_ADDRESS,
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ [NAME]: { contenthash: run.contenthash } }),
      ORIVON_TEST_DOH: `${run.gateways.url}/dns-query`,
      ...gatewayEnv
    }
  })
}

it.each([
  ['an IPNS key', (key: string, _root: string) => `ipns://${key}`],
  ['the content id of the list', (_key: string, root: string) => `ipfs://${root}`]
] as const)('takes the list when the name holds %s, and turns off the integration it names', async (_what, contenthashOf) => {
  const gateways = await startNamedGateway({ list: listFiles() }, { ipnsKeys: ['list'] })
  let app: ElectronApplication | undefined
  try {
    const contenthash = contenthashOf(gateways.keys['list'] ?? '', String(gateways.roots['list'] ?? ''))
    const shell = await launch({ contenthash, gateways }, ipfsGatewayEnv(gateways))
    app = shell.app
    const page = await openIntegrations(app, shell.chrome, '/health')
    const off = await waitFor(async () => (await wordsOf(page)).includes(OFF), ANSWER_TIMEOUT_MS)
    expect(off, `main said: ${mainOutput(app).split('\n').filter((line) => line.includes('revocation')).slice(-3).join(' | ')}`).toBe(true)
    expect(mainOutput(app)).not.toMatch(LEFT_OUT)
  } finally {
    if (app !== undefined) await closeElectron(app)
    await gateways.close()
  }
}, QA_TEST_TIMEOUT_MS + ANSWER_TIMEOUT_MS)

it('leaves out a list whose key only a source that was added could read, and the integration stays on', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-revocation-by-name-'))
  const tls = selfSigned(dir, ['127.0.0.1'])
  const added = await startNamedGateway({ list: listFiles() }, { tls, ipnsKeys: ['list'] })
  const gateways = await startNamedGateway({ elsewhere: { 'index.html': 'elsewhere' } })
  let app: ElectronApplication | undefined
  try {
    const source: Integration = { type: 'data-gathering', id: 'mirror', name: 'Example mirror', records: ['ipfs'], endpoint: added.url }
    const shell = await launch({ contenthash: `ipns://${added.keys['list'] ?? ''}`, gateways, installed: [source], args: [`--ignore-certificate-errors-spki-list=${tls.spki}`] }, { ...ipfsGatewayEnv(gateways), ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1' })
    app = shell.app
    const page = await openIntegrations(app, shell.chrome, '/health')
    const main = (): string => app === undefined ? '' : mainOutput(app)
    expect(await waitFor(async () => LEFT_OUT.test(main()), ANSWER_TIMEOUT_MS), main().split('\n').filter((line) => line.includes('revocation')).slice(-3).join(' | ')).toBe(true)
    expect(added.requests.some((request) => request.includes('/ipns/')), 'the added source was the one that had the key').toBe(true)
    expect(await wordsOf(page)).not.toContain(OFF)
  } finally {
    if (app !== undefined) await closeElectron(app)
    await added.close()
    await gateways.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, QA_TEST_TIMEOUT_MS + ANSWER_TIMEOUT_MS)
