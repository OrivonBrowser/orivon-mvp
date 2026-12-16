// An ipns:// DNS name whose DNSLink lists several values loads from the first of them, in DNSLink's sort order, that serves it, and is
// always at its ipns:// address. The values are the name's records: an IPNS name nobody publishes a record for, or an /ipfs/ value whose
// root no source serves, sorts first, so the walk cannot load it and loads the second. A value of a kind this version cannot load
// (Arweave) is skipped, and a name with only such values says so. The domain's own DDOC= records are read beside the values and
// change nothing about the load. Driven through the test seam: a gateway fixture for the blocks and a DNS-over-HTTPS responder
// (dnslink-doh-support.ts) for the TXT answers, so nothing leaves the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-ipns-dnslink-records.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { randomBytes } from 'node:crypto'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { activeTabInfo, evaluateRetrying, findChrome, HERMETIC_RESOLVER, tabViews, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { shortDnslinkValue } from '../../../protocols/resolution/pointer-text.js'
import { MOUNT_TIMEOUT_MS } from '../../../protocols/verifier-host/serve/sites.js'
import { startDohResponder } from '../../../../test/web3/dnslink-doh-support.js'

const LOAD_TIMEOUT_MS = MOUNT_TIMEOUT_MS + 15_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 2 + 6 * LOAD_TIMEOUT_MS
const HEX_A = 'a1'.repeat(32)
const HEX_B = 'b2'.repeat(32)
/** The second page's root sorts in the lowest hundredth of raw-leaf CIDs, and 200 random draws miss that about one run in eight. */
const DRAWS = 5_000

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** An IPNS key whose record nobody publishes and whose `/ipns/` value sorts before `published`'s, as DNSLink's sort would put it first. */
async function unpublishedKeyBefore (published: string): Promise<string> {
  for (let n = 0; n < DRAWS; n++) {
    const key = await generateKeyPair('Ed25519')
    const name = CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
    if (`/ipns/${name}` < `/ipns/${published}`) return name
  }
  throw new Error('no key sorts before the published one')
}

/** A raw-leaf CID that no gateway holds, whose `/ipfs/` value sorts before `served`'s, as DNSLink's sort would put it first. */
async function unservedCidBefore (served: string): Promise<string> {
  for (let n = 0; n < DRAWS; n++) {
    const cid = CID.createV1(0x55, await sha256.digest(randomBytes(32))).toString()
    if (`/ipfs/${cid}` < `/ipfs/${served}`) return cid
  }
  throw new Error('no CID sorts before the served one')
}

/** The Web3 Score page's text, where the site info says which row loaded the page, which record, and which were tried first. */
async function siteInfoText (app: ElectronApplication, chrome: Page): Promise<string> {
  const popupOf = (): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/'))
  await chrome.click('#web3-score-btn')
  if (!await waitFor(() => popupOf() !== undefined, 5_000)) throw new Error('the site info did not open')
  const popup = popupOf()!
  await waitFor(async () => (await popup.evaluate(() => document.body.innerText)).includes('Loaded from'), 8_000)
  const text = await popup.evaluate(() => document.body.innerText)
  await chrome.click('#web3-score-btn')
  await waitFor(() => popupOf() === undefined, 5_000)
  await chrome.waitForTimeout(400)
  return text
}

it('[app:ipns-dnslink-loads-from-its-values] loads an ipns:// DNS name from the first of its DNSLink values that serves it, always at its ipns:// address, and says so for a name with only values it cannot load', async () => {
  await runPhase('ipns-dnslink-records', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[ipns-dnslink-records] ${pass ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const gateway = await startNamedGateway({ multi: page('multi fixture'), single: page('single fixture'), second: page('second fixture') }, { ipnsKeys: ['multi'] })
    const multiKey = gateway.keys['multi']!
    const singleRoot = gateway.roots['single']!
    const secondRoot = gateway.roots['second']!
    const missingKey = await unpublishedKeyBefore(multiKey)
    const unservedRoot = await unservedCidBefore(secondRoot)
    const arweaveId = 'AbCdEfGh'.repeat(5) + 'xyz'
    const dns = await startDohResponder({
      '_dnslink.multi.example': [`dnslink=/ipns/${multiKey}`, `dnslink=/ipns/${missingKey}`, 'v=spf1 -all'],
      'multi.example': ['v=spf1 -all', `DDOC=0/${HEX_A}`, `DDOC=3/${HEX_B}`, 'DDOC=x/zz'],
      '_dnslink.blocks.example': [`dnslink=/ipfs/${unservedRoot}`, `dnslink=/ipfs/${secondRoot}`],
      '_dnslink.one.example': [`dnslink=/ipfs/${singleRoot}`],
      '_dnslink.arw.example': [`dnslink=/arw/${arweaveId}`],
      '_dnslink.apexfail.example': [`dnslink=/ipfs/${singleRoot}`],
      'apexfail.example': { status: 2 }
    })
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway), ORIVON_TEST_DOH: dns.url }
      })
      const running = app
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      check('the verifier host is listening', listening)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      const open = async (name: string, expected: { title: string }): Promise<{ ok: boolean, info: Awaited<ReturnType<typeof activeTabInfo>>, ms: number }> => {
        const started = Date.now()
        await clickAddressBarRetrying(chrome, `ipns://${name}`)
        const tab = await waitForTab(chrome, { address: `ipns://${name}/`, ...expected }, LOAD_TIMEOUT_MS)
        return { ok: tab.ok, info: tab.info, ms: Date.now() - started }
      }
      const pageText = async (): Promise<string> => {
        const view = (tabViews(running, chrome) as Page[]).find((w) => w.url().includes('.ipns.orivon'))
        return view === undefined ? '' : await evaluateRetrying(view, () => document.body.innerText)
      }

      // (a) and (d): two values, the first in sort order an IPNS name with no record, and DDOC= records at the apex that change nothing.
      const multi = await open('multi.example', { title: 'multi fixture' })
      check(`the second value loads at ipns://multi.example within the mount deadline (${String(multi.ms)} ms; ${JSON.stringify(multi.info)})`, multi.ok && multi.ms < MOUNT_TIMEOUT_MS)
      const asked = (key: string): number => gateway.requests.indexOf(`/ipns/${key}?format=ipns-record`)
      check(`the gateway was asked for the record of the first name (${String(asked(missingKey))}) before the second's (${String(asked(multiKey))})`, asked(missingKey) >= 0 && asked(missingKey) < asked(multiKey))
      const info = await siteInfoText(running, chrome)
      const words = `its DNSLink value ${shortDnslinkValue(`/ipns/${multiKey}`)}`
      check(`the site info names the DNSLink value that loaded (${info.slice(0, 400).replaceAll('\n', ' | ')})`, info.includes(words))
      check(`only the two TXT names were asked of DNS (${dns.queries.join(', ')})`, [...new Set(dns.queries)].sort().join(',') === 'TXT _dnslink.multi.example,TXT multi.example')

      // (f) two /ipfs/ values, the first a root that no source holds: it is passed over, and the second loads.
      const requestsBefore = gateway.requests.length
      const blocks = await open('blocks.example', { title: 'second fixture' })
      check(`the second /ipfs/ value loads at ipns://blocks.example within the mount deadline (${String(blocks.ms)} ms; ${JSON.stringify(blocks.info)})`, blocks.ok && blocks.ms < MOUNT_TIMEOUT_MS)
      const blockRequests = gateway.requests.slice(requestsBefore)
      const rootAsked = (cid: string): number => blockRequests.indexOf(`/ipfs/${cid}?format=raw`)
      check(`the gateway was asked for the root of the first value (${String(rootAsked(unservedRoot))}) before the second's (${String(rootAsked(secondRoot))})`, rootAsked(unservedRoot) >= 0 && rootAsked(unservedRoot) < rootAsked(secondRoot))
      const blocksInfo = await siteInfoText(running, chrome)
      check(`the site info names the value that loaded (${blocksInfo.slice(0, 400).replaceAll('\n', ' | ')})`, blocksInfo.includes(`its DNSLink value ${shortDnslinkValue(`/ipfs/${secondRoot}`)}`))
      check('the site info says the first value was tried first and not served', blocksInfo.includes('Tried first') && blocksInfo.includes(`the root of its DNSLink value ${shortDnslinkValue(`/ipfs/${unservedRoot}`)}`))

      // (c) a one-value name loads as it always did.
      const one = await open('one.example', { title: 'single fixture' })
      check(`a one-value name loads at its ipns:// address (${JSON.stringify(one.info)})`, one.ok)

      // (e) an apex that answers SERVFAIL does not hold or fail the name.
      const failing = await open('apexfail.example', { title: 'single fixture' })
      check(`a name whose apex query fails loads its value (${JSON.stringify(failing.info)})`, failing.ok && failing.ms < MOUNT_TIMEOUT_MS)

      // (b) a name with only an Arweave value says what it points to.
      await clickAddressBarRetrying(chrome, 'ipns://arw.example')
      const unsupported = await waitForTab(chrome, { title: 'This kind of site is not supported' }, LOAD_TIMEOUT_MS)
      check(`a name with only an Arweave value gives the unsupported page (${JSON.stringify(unsupported.info)})`, unsupported.ok)
      const words2 = `This name points to an Arweave record (its DNSLink value ${shortDnslinkValue(`/arw/${arweaveId}`)}), which this version of Orivon cannot load yet.`
      const text = await pageText()
      check(`it says so in the Arweave words (${text.slice(0, 300).replaceAll('\n', ' | ')})`, text.includes(words2))

      expect(multi.ok && blocks.ok && one.ok && failing.ok && unsupported.ok).toBe(true)
      expect(text).toContain(words2)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await dns.close()
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
