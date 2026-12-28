// WEB_FETCH_0_1 on a computer whose system settings carry a manual proxy on this computer, which the page reader refuses to read through unless Orivon looks the
// names up itself. With "Look up site addresses in Orivon, not in your proxy" off the read is `unavailable` before any request, and nothing reaches the proxy. With
// it on, a read is made to the address Orivon looked up and judged: the name is asked of the fake DNS server once, behind the proxy, and the proxy is sent
// `CONNECT <address>:<port>` and nothing that names the website; Chromium's net log shows no resolution of the name on this computer and no connection that leaves
// it. Each redirect is looked up and pinned in turn, and a name that leads to a local network, and a redirect to one, are refused before a request is sent. Turned
// off again, the read is refused again. `orivon://report` counts the reads by road and states no website, address or url with the counts. The Linux case reads
// GNOME's settings; Windows' are written as Internet Options writes them, and the macOS case changes the runner's own network settings, so it runs only on
// GitHub's runner (`node scripts/ci/cross-os.mjs --systems windows,macos --specs test/integrations/e2e-web-fetch-pinned.test.ts`).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-web-fetch-pinned.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, ABSENCE_SETTLE_MS, waitFor } from '../support/smoke-helpers.mjs'
import { readConnectedAddresses, readNetLog, startNetLog, stopNetLog } from '../web3/root-dot-support.js'
import { gnomeProxy, macosProxy, resolved, startLoggingProxy, waitForAnswer, windowsManualProxy } from '../web3/system-proxy-support.js'
import type { LoggingProxy } from '../web3/system-proxy-support.js'
import { relayCertificate, reportedRelay, setRelaySwitch, startFakeDoh } from '../web3/name-relay-support.js'
import type { FakeDoh } from '../web3/name-relay-support.js'
import { ARTICLE_WORDS, HOST_A, HOST_B, HOST_INSIDE, READER, launchReader, startPageServer } from './web-fetch-support.js'
import type { PageServer, Read, ReaderRun } from './web-fetch-support.js'

const LINUX = process.platform === 'linux'
const WINDOWS = process.platform === 'win32'
const MACOS = process.platform === 'darwin'
/** The macOS case writes the computer's network settings, so it runs only on a runner that is thrown away. */
const ON_RUNNER = MACOS && process.env['GITHUB_ACTIONS'] === 'true'
const SETUP_TIMEOUT_MS = 480_000
const CLEANUP_TIMEOUT_MS = 60_000

/** The DNS host the relay's lookups go to, and the addresses the fake DNS server gives the websites: public ones, which nothing answers at but the proxy's tunnels. */
const DOH_HOST = 'dns.relay.test'
const ADDRESS_A = '93.184.216.34'
const ADDRESS_B = '93.184.216.35'
/** An address of a local network: a name that leads there must never be read. */
const LOCAL_ADDRESS = '192.168.1.5'

const tls = relayCertificate()
let scratch = ''

beforeAll(() => { scratch = mkdtempSync(join(tmpdir(), 'orivon-web-fetch-pinned-')) })

afterAll(async () => {
  rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/**
 * Every name hidden from this computer's resolver but loopback, the names under `relay.test` (the DNS host's) and the three websites', which the relay asks this
 * computer's rules and hosts file for before it asks the DNS server (a hidden name is `not-found` there and never reaches the server): the net log then shows
 * whether anything resolved them with a packet.
 */
const RESOLVER = `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE *.relay.test, EXCLUDE ${HOST_A}, EXCLUDE ${HOST_B}, EXCLUDE ${HOST_INSIDE}`

interface ProxySettings {
  readonly env: Record<string, string>
  readonly restore: () => void
}

const COMPUTERS: ReadonlyArray<{ readonly name: string, readonly applies: boolean, readonly set: (port: number) => Promise<ProxySettings> }> = [
  { name: 'GNOME settings', applies: LINUX, set: async (port) => ({ env: gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), port).env, restore: () => {} }) },
  {
    name: 'Windows settings, written as Internet Options writes them,',
    applies: WINDOWS,
    set: async (port) => ({ env: {}, restore: windowsManualProxy('both', { server: `127.0.0.1:${String(port)}`, bypass: '<local>', detect: false }).restore })
  },
  {
    name: 'macOS settings',
    applies: ON_RUNNER,
    set: async (port) => {
      const mac = macosProxy()
      await mac.manual(port, ['*.local', '169.254/16'])
      return { env: {}, restore: mac.restore }
    }
  }
]

/** The settings this system carries: none on a macOS computer that is not a runner, where the tests are skipped when they start. */
const computer = COMPUTERS.find((candidate) => candidate.applies)

describe(`a computer whose ${computer?.name ?? 'system settings'} carry a manual proxy on this computer`, () => {
  let proxy: LoggingProxy
  let doh: FakeDoh
  let pages: PageServer
  let run: ReaderRun
  let settings: ProxySettings
  let netLog = ''

  const url = (host: string, path: string): string => run.pages.url(host, path)
  /** The targets of every `CONNECT` the proxy was sent for a page of the fixture server: whatever port it names. */
  const toPages = (): string[] => proxy.connects.map((connect) => connect.target).filter((target) => target.endsWith(`:${String(pages.port)}`))
  /** The questions of the DNS server about `name` for an IPv4 address. */
  const askedFor = (name: string): number => doh.asked.filter((question) => question === `${name} A`).length

  /** Starts the read and answers the question it raises, which the first read of a website draws: a yes is kept, so a later read of that website asks nothing. */
  async function readAllowing (address: string): Promise<Read> {
    const pending = run.read(address)
    await waitQuestion(run.app)
    await answerQuestion(run.app, 'Allow')
    return await pending
  }

  /** Closes the tab in front, which is Settings once the switch is changed, so the site that reads is in front again: a question draws in front of the tab that asked. */
  async function closeSettings (): Promise<void> {
    await run.chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('tab.close') })
    const gone = await waitFor(() => !run.app.windows().some((w) => w.url().startsWith('orivon://settings') && !w.isClosed()))
    expect(gone, 'Settings is closed').toBe(true)
  }

  /** Waits until the default session answers a page as the relay's own listener (a proxy on this computer that is not the system's), or as the system's again. */
  async function waitForRoad (relayRuns: boolean): Promise<void> {
    if (!relayRuns) {
      await waitForAnswer(run.app, url(HOST_A, '/'), new RegExp(`^PROXY 127\\.0\\.0\\.1:${String(proxy.port)}$`), 30_000)
      return
    }
    let last = ''
    const found = await waitFor(async () => {
      last = (await resolved(run.app, url(HOST_A, '/')))['default'] ?? ''
      const port = /^PROXY 127\.0\.0\.1:(\d+)$/.exec(last)?.[1]
      return port !== undefined && Number(port) !== proxy.port
    }, 30_000)
    if (!found) throw new Error(`the default session still answers ${last}`)
  }

  /** What `orivon://report` states of the pages read, once the report holds a read on each of `roads`. */
  async function reportedReads (roads: readonly string[]): Promise<{ readonly roads: Record<string, number>, readonly text: string }> {
    let roadsSeen: Record<string, number> = {}
    let whole = ''
    await waitFor(async () => {
      const shown = await reportedRelay(run.app, run.chrome)
      whole = shown.text
      try {
        roadsSeen = (JSON.parse(whole) as { diagnostics?: { webFetch?: { roads?: Record<string, number> } } }).diagnostics?.webFetch?.roads ?? {}
      } catch {
        roadsSeen = {}
      }
      return roads.every((road) => (roadsSeen[road] ?? 0) > 0)
    }, 30_000)
    return { roads: roadsSeen, text: whole }
  }

  beforeEach(({ skip }) => { if (computer === undefined) skip() })

  beforeAll(async () => {
    if (computer === undefined) return
    netLog = join(scratch, 'pinned-net.json')
    proxy = await startLoggingProxy()
    doh = await startFakeDoh(tls)
    pages = await startPageServer()
    // Behind this proxy the DNS host reaches the fake server, and each address reaches the page server: a CONNECT for a name reaches nothing.
    proxy.tunnelTo(DOH_HOST, doh.port)
    proxy.tunnelTo(`${ADDRESS_A}:${String(pages.port)}`, pages.port)
    proxy.tunnelTo(`${ADDRESS_B}:${String(pages.port)}`, pages.port)
    doh.answer(HOST_A, { address: ADDRESS_A })
    doh.answer(HOST_B, { address: ADDRESS_B })
    doh.answer(HOST_INSIDE, { address: LOCAL_ADDRESS })
    settings = await computer.set(proxy.port)
    run = await launchReader({
      pages,
      proxy,
      env: { ...settings.env, ORIVON_TEST_NAME_RELAY_DOH_URL: `https://${DOH_HOST}/dns-query` },
      resolver: RESOLVER,
      trusts: [tls.spki],
      withoutDesktop: true
    })
    await stubNativeDialogs(run.app)
    // The system's proxy is copied into the sessions before anything is asked of it.
    await waitForRoad(false)
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    if (run !== undefined) expect(await noNativeDialogs(run.app).catch(() => [])).toEqual([])
    await run?.close().catch(() => {})
    settings?.restore()
    await proxy?.close()
    await doh?.close()
  }, CLEANUP_TIMEOUT_MS)

  it('[app:web-fetch-0-1-refuses-a-proxy-on-this-computer-or-a-local-network] with the setting off a read is unavailable before any request while the system\'s proxy is on this computer, and nothing reaches the proxy, the website or the DNS server', async () => {
    const read = await readAllowing(url(HOST_A, '/article'))
    expect(read).toEqual({ value: null, error: 'unavailable' })
    expect(toPages(), 'the proxy was asked for nothing').toEqual([])
    expect(run.pages.hits, 'and the website heard nothing').toEqual([])
    expect(doh.asked, 'no name was looked up').toEqual([])
    expect((await run.record()).at(-1)).toMatchObject({ caller: READER, outcome: 'proxy', bytes: 0 })
  }, QA_TEST_TIMEOUT_MS)

  it('[app:web-fetch-0-1-reads-behind-a-local-proxy-at-the-address-it-judged] with the setting on a read is made to the address Orivon looked up and judged: the DNS server is asked once, the proxy is sent CONNECT for the address and never the name, and the page is read', async () => {
    await setRelaySwitch(run.app, run.chrome, true)
    await closeSettings()
    await waitForRoad(true)
    await startNetLog(run.app, netLog)
    const before = run.pages.hits.length
    const read = await run.read(url(HOST_A, '/article'))
    expect(read.error).toBeNull()
    expect(read.value).toMatchObject({ url: url(HOST_A, '/article'), status: 200, contentType: 'text/html; charset=utf-8', truncated: false, trust: 'untrusted' })
    for (const words of ARTICLE_WORDS) expect(read.value?.text).toContain(words)
    expect(toPages(), 'the proxy was asked for the address that was judged, once').toEqual([`${ADDRESS_A}:${String(pages.port)}`])
    expect(proxy.seen.filter((line) => line.includes(HOST_A)), 'and never for the name').toEqual([])
    expect(askedFor(HOST_A), 'the name was looked up once, by Orivon, through the proxy').toBe(1)
    expect(run.pages.hits.length - before, 'the website was asked for the page once').toBe(1)
    expect(run.pages.hits.at(-1)).toMatchObject({ host: HOST_A, path: '/article' })
    const headers = run.pages.hits.at(-1)?.headers ?? {}
    for (const name of ['cookie', 'authorization', 'referer', 'origin']) expect(headers[name], `no ${name} header`).toBeUndefined()
    expect((await run.record()).at(-1)).toMatchObject({ caller: READER, origin: `https://${HOST_A}:${String(pages.port)}`, outcome: 'read', status: 200 })

    const again = await run.read(url(HOST_A, '/plain'))
    expect(again.value, 'a second read of the website, which may ride the connection of the first, is read').toMatchObject({ status: 200, text: 'Plain text page.\nSecond line.' })
    expect(toPages().every((target) => target === `${ADDRESS_A}:${String(pages.port)}`), 'by the same address').toBe(true)
  }, QA_TEST_TIMEOUT_MS)

  it('[app:web-fetch-0-1-reads-behind-a-local-proxy-at-the-address-it-judged] a redirect to another website is looked up, judged and pinned in turn before it is followed, and its page is read at its own address', async () => {
    const read = await readAllowing(url(HOST_A, '/to-b'))
    expect(read.error).toBeNull()
    expect(read.value).toMatchObject({ url: url(HOST_B, '/landed'), text: 'Landed on the other website.' })
    expect(new Set(toPages()), 'each website was reached at the address of its own lookup').toEqual(new Set([`${ADDRESS_A}:${String(pages.port)}`, `${ADDRESS_B}:${String(pages.port)}`]))
    expect(proxy.seen.filter((line) => line.includes(HOST_A) || line.includes(HOST_B)), 'the proxy heard neither name').toEqual([])
    expect(askedFor(HOST_B)).toBe(1)
    expect(run.pages.hits.at(-1)).toMatchObject({ host: HOST_B, path: '/landed' })
  }, QA_TEST_TIMEOUT_MS)

  it('[app:web-fetch-0-1-pinned-read-refuses-a-name-that-leads-inside] a name that leads to a local network, and a redirect to one, are unavailable before any request is sent, whatever the proxy would have carried', async () => {
    const before = [toPages().length, run.pages.hits.length]
    const direct = await readAllowing(url(HOST_INSIDE, '/secret'))
    expect(direct).toEqual({ value: null, error: 'unavailable' })
    expect(askedFor(HOST_INSIDE), 'the name was looked up, and its answer judged').toBeGreaterThanOrEqual(1)
    expect((await run.record()).at(-1)).toMatchObject({ caller: READER, origin: `https://${HOST_INSIDE}:${String(pages.port)}`, outcome: 'inside', bytes: 0 })

    const redirected = await run.read(url(HOST_A, '/to-inside'))
    expect(redirected, 'a redirect to a website that was allowed and leads inside is stopped before it is followed').toEqual({ value: null, error: 'unavailable' })
    expect((await run.record()).at(-1)).toMatchObject({ origin: `https://${HOST_INSIDE}:${String(pages.port)}`, outcome: 'inside' })
    await delay(ABSENCE_SETTLE_MS)
    expect(toPages().length - before[0]!, 'the proxy was asked for at most the hop that was judged public, which may ride a connection already open').toBeLessThanOrEqual(1)
    expect(new Set(toPages()), 'and never for the address that leads inside, nor for the name').toEqual(new Set([`${ADDRESS_A}:${String(pages.port)}`, `${ADDRESS_B}:${String(pages.port)}`]))
    expect(proxy.seen.filter((line) => line.includes(HOST_INSIDE) || line.includes(LOCAL_ADDRESS))).toEqual([])
    expect(run.pages.hits.length - before[1]!, 'and the website heard the hop that led there, and no other').toBe(1)
    expect(run.pages.hits.at(-1)).toMatchObject({ host: HOST_A, path: '/to-inside' })
    expect(run.pages.hits.some((hit) => hit.host === HOST_INSIDE)).toBe(false)
  }, QA_TEST_TIMEOUT_MS)

  it('[app:web-fetch-0-1-reads-behind-a-local-proxy-at-the-address-it-judged] nothing resolves a website\'s name on this computer while the setting is on, and no connection leaves it but the loopback ones to the proxy and the pinned endpoint', async () => {
    await stopNetLog(run.app)
    for (const host of [HOST_A, HOST_B, HOST_INSIDE]) {
      const facts = await readNetLog(netLog, host)
      if (host === HOST_INSIDE) expect(facts.requests, 'no request was made for the name that leads inside').toBe(0)
      else expect(facts.requests, `the net log covers the reads of ${host}`).toBeGreaterThan(0)
      const transactions = facts.lookups.filter((line) => /HOST_RESOLVER_(MANAGER_JOB|DNS_TASK|SYSTEM_TASK|MANAGER_.*ATTEMPT|.*PROC)|DNS_TRANSACTION/.test(line) && !line.includes('MANAGER_REQUEST'))
      expect(transactions, `this computer's resolver was asked for ${host}`).toEqual([])
    }
    const addresses = await readConnectedAddresses(netLog)
    expect(addresses.length, 'the net log saw connections').toBeGreaterThan(0)
    for (const address of addresses) expect(address, 'a connection that left this computer').toMatch(/^(127\.0\.0\.1|\[::1\]):\d+$/)
  }, QA_TEST_TIMEOUT_MS)

  it('[app:web-fetch-0-1-reads-behind-a-local-proxy-at-the-address-it-judged] the report counts the reads by the road they took, pinned among them, and states no website, address or url with the counts', async () => {
    const stated = await reportedReads(['pinned', 'inside-proxy'])
    expect(stated.roads['pinned'], 'the reads made to a judged address').toBeGreaterThanOrEqual(4)
    expect(stated.roads['inside-proxy'], 'the read the setting off refused').toBeGreaterThanOrEqual(1)
    expect(Object.keys(stated.roads).every((road) => ['server', 'proxied', 'unjudged', 'inside-proxy', 'pinned'].includes(road))).toBe(true)
    expect(JSON.stringify(stated.roads)).not.toMatch(/test|93\.|192\.|https/)
  }, QA_TEST_TIMEOUT_MS)

  it('[app:web-fetch-0-1-refuses-a-proxy-on-this-computer-or-a-local-network] turned off again, the setting refuses the same read as before, and nothing reaches the proxy or the website', async () => {
    await setRelaySwitch(run.app, run.chrome, false)
    await waitForRoad(false)
    const requests = [toPages().length, run.pages.hits.length, doh.asked.length]
    expect(await run.read(url(HOST_A, '/article'))).toEqual({ value: null, error: 'unavailable' })
    expect((await run.record()).at(-1)).toMatchObject({ caller: READER, outcome: 'proxy', bytes: 0 })
    expect([toPages().length, run.pages.hits.length, doh.asked.length]).toEqual(requests)
  }, QA_TEST_TIMEOUT_MS)
})
