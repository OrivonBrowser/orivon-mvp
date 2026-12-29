// `orivon.fetch`, what carries a read: the fences, redirects, bodies, ranges, aborts, cookies and CORS, driven from a real page in the real shell. The pages are
// loopback origins made apps by the developer-only registration, so the e2e build is required. The fixture websites are named hosts the browser maps to this
// computer, served over TLS, with a record of every request that reached them (test/capabilities/orivon-fetch-support.ts); the address check is told which of
// the names are public and which lead inside, as for the page reader (src/main/route/public-read/public-read-test-seam.ts).
//   - This computer and the local network are never reached, by any spelling or any name that leads there, a redirect that leads there included, and a page
//     is told no reason that could map a network.
//   - A redirect is followed and the last address is reported; twenty are followed and a twenty-first is unavailable.
//   - A body of 3 MiB and one that does not say its size arrive whole, byte for byte, from a website and from an integration's scheme; `range` answers the
//     slice a server holds, and the whole where it holds none.
//   - Aborting before the head and in the middle of the body ends the read `closed` and the server sees it go; the slots such reads held are free again.
//   - A read carries no cookie, no origin, no referrer and no credential, stores no cookie the server sets, and needs no CORS header of the site it reads.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/capabilities/e2e-orivon-fetch-transport.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { findChrome, findViewShowing, tabViews, waitFor } from '../support/smoke-helpers.mjs'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { visit } from '../support/qa-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { launchPhase, startRig, ownedByPublisher } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { abortBeforeHead, abortMidBody, BIG_BYTES, cookieNames, HOST_A, HOST_B, HOST_INSIDE, HOST_REBIND, installSite, lettersSha256, MAP_FIXTURE_HOSTS, nameFixtures, overTheLimit, pageOwnFetch, readAddress, setCookie, startFetchServer, STREAM_BYTES } from './orivon-fetch-support.js'
import type { FetchServer, Read } from './orivon-fetch-support.js'

const TEST_TIMEOUT_MS = 900_000
const SETUP_TIMEOUT_MS = 300_000
const PROTOCOL_SITE = 'fetchtransport.eth'
const SLOW_MS = 8_000
const CONCURRENT_FETCHES = 16
const MIB = 1024 * 1024

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

let pages: FetchServer
let rig: Rig
let app: ElectronApplication
let chrome: Page
let caller: AppServer

const at = (host: string, path: string): string => pages.url(host, path)
/** The calling page, in the tab in front: left as it is while it shows, opened again once an address opened in the tab has replaced it (opening it again over itself would reload it under the call). */
const callerView = async (): Promise<Page> => (findViewShowing(app, chrome, `${caller.origin}/`) as Page | undefined) ?? await visit(app, chrome, `${caller.origin}/`)
/** A read from the calling page. */
const read = async (input: string, init: { method?: string, headers?: Record<string, string> } | null = null, wantBody = true): Promise<Read> =>
  await pageCall(caller, await callerView(), readAddress, input, init, wantBody)
const hitsOn = (path: string): number => pages.hits.filter((hit) => hit.path.split('?')[0] === path).length

beforeAll(async () => {
  pages = await startFetchServer()
  const protocol = await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.fetch.transport', protocolId: 'fix', protocolName: 'Fetch transport protocol', slowMs: SLOW_MS }))
  rig = await startRig({ protocol }, {})
  app = await launchPhase(rig, {
    names: { [PROTOCOL_SITE]: 'protocol' },
    owners: ownedByPublisher(PROTOCOL_SITE),
    env: { ORIVON_DEV_ORIGINS: '1' },
    args: [MAP_FIXTURE_HOSTS, `--ignore-certificate-errors-spki-list=${pages.spki}`]
  })
  await stubNativeDialogs(app)
  chrome = findChrome(app)
  await installSite(app, `https://${PROTOCOL_SITE}`, 1)
  await nameFixtures(app, pages.port)
  caller = await startAppServer()
  await grantApp(app, caller.origin, appManifest('fetch-transport', { fetch: {} }), [{ capability: 'fetch', patterns: [] }])
}, SETUP_TIMEOUT_MS)

afterAll(async () => {
  expect(await noNativeDialogs(app).catch(() => [])).toEqual([])
  if (app !== undefined) await closeElectron(app)
  await caller?.close()
  await rig?.close()
  await pages?.close()
})

it('[app:orivon-fetch-refuses-this-computer-and-the-local-network] a read never reaches this computer or the local network, by any spelling, by a name that leads there or by a redirect to it, and the page is told no reason', async () => {
  await runPhase('orivon-fetch-fences', async (check) => {
    const written = [
      'localhost', `https://localhost:${String(pages.port)}/secret`, `https://127.0.0.1:${String(pages.port)}/secret`, 'https://[::1]/', 'https://[::ffff:127.0.0.1]/',
      'https://2130706433/', 'https://0x7f000001/', 'https://127.1/', 'https://192.168.1.10/', 'https://10.0.0.5/x', 'https://169.254.169.254/latest', 'https://[fd00::1]/'
    ]
    for (const input of written) {
      const refused = await read(input)
      check(`${input}: invalid, with no platformCode (${JSON.stringify(refused)})`, !refused.ok && refused.code === 'invalid' && refused.platformCode === null)
    }
    const credentials = await read(`https://user:secret@${HOST_A}:${String(pages.port)}/echo`)
    check(`credentials in the address are invalid (${JSON.stringify(credentials)})`, !credentials.ok && credentials.code === 'invalid')
    const port = await read(`https://${HOST_A}:8443/echo`)
    check(`a port the name's scheme does not use is invalid on a name the built-in engine decides (${JSON.stringify(port)})`, !port.ok && port.code === 'invalid')
    for (const input of ['file:///etc/passwd', 'data:text/plain,hello', 'blob:https://example.com/x', 'javascript:alert(1)', 'about:blank', 'orivon://settings/']) {
      const refused = await read(input)
      check(`${input}: invalid (${JSON.stringify(refused)})`, !refused.ok && refused.code === 'invalid')
    }

    const inside = await read(at(HOST_INSIDE, '/secret'))
    check(`a name that leads inside is unavailable with no platformCode, whatever it was asked for (${JSON.stringify(inside)})`, !inside.ok && inside.code === 'unavailable' && inside.platformCode === null)
    const viaInside = await read(at(HOST_A, '/to-inside'))
    check(`a redirect to a name that leads inside is unavailable with no platformCode (${JSON.stringify(viaInside)})`, !viaInside.ok && viaInside.code === 'unavailable' && viaInside.platformCode === null)
    const viaLoopback = await read(at(HOST_A, '/to-loopback'))
    check(`a redirect to this computer's address is unavailable with no platformCode (${JSON.stringify(viaLoopback)})`, !viaLoopback.ok && viaLoopback.code === 'unavailable' && viaLoopback.platformCode === null)
    check(`the website was asked for none of what this computer holds (${String(hitsOn('/secret'))} requests for it)`, hitsOn('/secret') === 0)
    check('the redirects themselves were asked, so the refusals were the read\'s own', hitsOn('/to-inside') === 1 && hitsOn('/to-loopback') === 1)

    const rebinding = await read(at(HOST_REBIND, '/secret'))
    check(`a name the check took as public that leads to this computer when it is connected to is unavailable with no platformCode (${JSON.stringify(rebinding)})`, !rebinding.ok && rebinding.code === 'unavailable' && rebinding.platformCode === null)

    const control = await read(at(HOST_A, '/echo'))
    check(`a public fixture name is read (${JSON.stringify(control)})`, control.ok && control.status === 200)
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)

it('[app:orivon-fetch-follows-redirects-and-reports-the-final-address] a read follows the redirects of a server and of an integration, reports the last address and says it was redirected, refuses a twenty-first, and answers a server\'s own 404 as it sent it', async () => {
  await runPhase('orivon-fetch-redirects', async (check) => {
    const plain = await read(at(HOST_A, '/echo'))
    check(`a read that was not redirected says so (${JSON.stringify([plain.redirected, plain.url])})`, plain.ok && plain.redirected === false && plain.url === at(HOST_A, '/echo'))
    const old = await read(at(HOST_A, '/old'))
    check(`a 301 is followed and the last address is reported (${JSON.stringify(old)})`, old.ok && old.status === 200 && old.redirected === true && old.url === at(HOST_A, '/echo?from=old'))
    const across = await read(at(HOST_A, '/to-b'))
    check(`a redirect to another website is followed (${JSON.stringify(across)})`, across.ok && across.redirected === true && across.url === at(HOST_B, '/landed') && across.text === 'landed on the other website')
    const twenty = await read(at(HOST_A, '/chain/20'))
    check(`twenty redirects are followed (${JSON.stringify(twenty)})`, twenty.ok && twenty.redirected === true && twenty.url === at(HOST_A, '/chain/0') && twenty.text === 'the end of the chain')
    const tooMany = await read(at(HOST_A, '/chain/21'))
    check(`a twenty-first is unavailable with no platformCode (${JSON.stringify(tooMany)})`, !tooMany.ok && tooMany.code === 'unavailable' && tooMany.platformCode === null)
    const unserved = await read(at(HOST_A, '/to-unserved'))
    check(`a redirect to a scheme no installed integration serves is unavailable with no platformCode (${JSON.stringify(unserved)})`, !unserved.ok && unserved.code === 'unavailable' && unserved.platformCode === null)
    const gone = await read(at(HOST_A, '/gone'))
    check(`a server's own 404 is answered as it sent it, body included, and was not checked (${JSON.stringify(gone)})`, gone.ok && gone.status === 404 && gone.checked === false && gone.text === 'the server\'s own not-found page')

    const moved = await read('fixproto://hello/old')
    check(`an integration's 301 is followed and its last address is written as the integration writes it (${JSON.stringify(moved)})`, moved.ok && moved.redirected === true && moved.url === 'fixproto://hello/page')
    const away = await read('fixproto://hello/away')
    check(`and so is its 302 to another address of the scheme (${JSON.stringify(away)})`, away.ok && away.redirected === true && away.url === 'fixproto://hello/page' && away.text?.includes('A page of hello.') === true)
    const canonical = await read('fixproto://hi/')
    check(`the scheme's own rewrite of a name into the form pages write is no redirect of the content's (${JSON.stringify(canonical)})`, canonical.ok && canonical.redirected === false && canonical.url === 'fixproto://hello/')
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)

it('[app:orivon-fetch-streams-large-bodies-and-ranges] a body of 3 MiB and one that does not say its size arrive whole from a website and from an integration, byte for byte, a range answers the slice a server holds and the whole where it holds none, and a HEAD read has no body', async () => {
  await runPhase('orivon-fetch-bodies', async (check) => {
    const whole = lettersSha256(0, BIG_BYTES)
    const big = await read(at(HOST_A, '/big'))
    check(`a website's body of ${String(BIG_BYTES)} bytes arrives whole, every byte (${JSON.stringify([big.status, big.bytes, big.sha256 === whole, big.bodyError])})`, big.ok && big.status === 200 && big.bytes === BIG_BYTES && big.sha256 === whole && big.headers?.['content-length'] === String(BIG_BYTES))
    const stream = await read(at(HOST_A, '/stream'))
    check(`and so does one that does not say its size (${JSON.stringify([stream.status, stream.bytes, stream.sha256 === lettersSha256(0, STREAM_BYTES), stream.bodyError])})`, stream.ok && stream.bytes === STREAM_BYTES && stream.sha256 === lettersSha256(0, STREAM_BYTES))
    const bigScheme = await read('fixproto://hello/big')
    check(`an integration's body of ${String(BIG_BYTES)} bytes arrives whole, every byte (${JSON.stringify([bigScheme.status, bigScheme.bytes, bigScheme.sha256 === whole, bigScheme.bodyError])})`, bigScheme.ok && bigScheme.status === 200 && bigScheme.bytes === BIG_BYTES && bigScheme.sha256 === whole)
    const streamScheme = await read('fixproto://hello/stream')
    check(`and so does its body that does not say its size (${JSON.stringify([streamScheme.status, streamScheme.bytes, streamScheme.sha256 === lettersSha256(0, STREAM_BYTES), streamScheme.bodyError])})`, streamScheme.ok && streamScheme.bytes === STREAM_BYTES && streamScheme.sha256 === lettersSha256(0, STREAM_BYTES))

    const slice = await read(at(HOST_A, '/big'), { headers: { range: 'bytes=1000-1999' } })
    check(`a range of a website that holds ranges answers 206 and that slice (${JSON.stringify([slice.status, slice.headers?.['content-range'], slice.bytes])})`, slice.ok && slice.status === 206 && slice.headers?.['content-range'] === `bytes 1000-1999/${String(BIG_BYTES)}` && slice.bytes === 1000 && slice.sha256 === lettersSha256(1000, 2000))
    const open = await read(at(HOST_A, '/big'), { headers: { range: `bytes=${String(BIG_BYTES - 700)}-` } })
    check(`an open-ended range answers the tail (${JSON.stringify([open.status, open.bytes])})`, open.ok && open.status === 206 && open.bytes === 700 && open.sha256 === lettersSha256(BIG_BYTES - 700, BIG_BYTES))
    const suffix = await read(at(HOST_A, '/big'), { headers: { range: 'bytes=-500' } })
    check(`a suffix range answers the last bytes (${JSON.stringify([suffix.status, suffix.bytes])})`, suffix.ok && suffix.status === 206 && suffix.bytes === 500 && suffix.sha256 === lettersSha256(BIG_BYTES - 500, BIG_BYTES))
    const schemeSlice = await read('fixproto://hello/big', { headers: { range: 'bytes=1048570-1048589' } })
    check(`an integration's body answers a range across the end of its first chunk (${JSON.stringify([schemeSlice.status, schemeSlice.headers?.['content-range'], schemeSlice.bytes])})`, schemeSlice.ok && schemeSlice.status === 206 && schemeSlice.bytes === 20 && schemeSlice.sha256 === lettersSha256(1048570, 1048590))
    const unranged = await read(at(HOST_A, '/stream'), { headers: { range: 'bytes=0-9' } })
    check(`a server that holds no ranges answers 200 and the whole (${JSON.stringify([unranged.status, unranged.bytes])})`, unranged.ok && unranged.status === 200 && unranged.bytes === STREAM_BYTES)

    const head = await read(at(HOST_A, '/big'), { method: 'HEAD' })
    check(`a HEAD read answers the head with no body (${JSON.stringify([head.status, head.hasBody, head.headers?.['content-length']])})`, head.ok && head.status === 200 && head.hasBody === false && head.headers?.['content-length'] === String(BIG_BYTES))

    const invalid: Array<[string, string, { method?: string, headers?: Record<string, string> }]> = [
      ['a method that is neither GET nor HEAD', at(HOST_A, '/echo'), { method: 'POST' }],
      ['a header the page may not choose', at(HOST_A, '/echo'), { headers: { accept: 'text/plain' } }],
      ['two ranges', at(HOST_A, '/big'), { headers: { range: 'bytes=0-1,5-6' } }],
      ['a range in other units', at(HOST_A, '/big'), { headers: { range: 'items=0-1' } }],
      ['a range with no end or start', at(HOST_A, '/big'), { headers: { range: 'bytes=-' } }]
    ]
    const echoesBefore = hitsOn('/echo')
    for (const [what, input, init] of invalid) {
      const refused = await read(input, init)
      check(`${what} is invalid (${JSON.stringify(refused)})`, !refused.ok && refused.code === 'invalid' && refused.platformCode === null)
    }
    const long = await read(`${at(HOST_A, '/echo?q=')}${'a'.repeat(2100)}`)
    check(`an address of more than 2,048 characters is invalid (${JSON.stringify(long)})`, !long.ok && long.code === 'invalid')
    check(`none of the refused calls reached the website (${String(hitsOn('/echo') - echoesBefore)} requests for /echo made by them)`, hitsOn('/echo') === echoesBefore)
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)

it('[app:orivon-fetch-abort-closes-the-read] aborting a read before its head or in the middle of its body ends it closed with no AbortError, the server sees it go and the browser stops sending, and the slots an aborted read held are free again', async () => {
  await runPhase('orivon-fetch-abort', async (check) => {
    const view = await callerView()
    const before = await pageCall(caller, view, abortBeforeHead, at(HOST_A, '/hang?abort=1'), 400)
    check(`aborting before the head ends the call closed, not AbortError, with no platformCode (${JSON.stringify(before)})`, !before.ok && before.code === 'closed' && before.name === 'OrivonError' && before.platformCode === null && before.ms < 10_000)
    check('and the website saw the request go', await waitFor(() => pages.hung.closed >= 1, 20_000))

    const slow = await pageCall(caller, view, abortBeforeHead, 'fixproto://slow/', 500)
    check(`the same through an integration that is still working on the name (${JSON.stringify(slow)})`, !slow.ok && slow.code === 'closed' && slow.ms < SLOW_MS)

    const middle = await pageCall(caller, view, abortMidBody, at(HOST_A, '/endless'), 64 * 1024)
    check(`aborting in the middle of the body errors its stream closed (${JSON.stringify(middle)})`, middle.status === 200 && middle.ended === 'error' && middle.code === 'closed' && middle.name === 'OrivonError' && middle.taken >= 64 * 1024)
    check(`the website saw the answer end (${JSON.stringify(pages.endless)})`, await waitFor(() => pages.endless.closed >= 1, 20_000))
    const written = pages.endless.bytes
    await new Promise<void>((resolve) => { setTimeout(resolve, 1_500) })
    check(`and the browser took no more than the page had asked for: the website was held back by it (${String(written)} bytes written, none after the end: ${String(pages.endless.bytes)})`, written < 32 * MIB && pages.endless.bytes === written)

    const schemeMiddle = await pageCall(caller, view, abortMidBody, 'fixproto://hello/big', MIB)
    check(`the same for an integration's body (${JSON.stringify(schemeMiddle)})`, schemeMiddle.ended === 'error' && schemeMiddle.code === 'closed')
    const after = await read('fixproto://hello/big')
    check(`and the next read of that body is whole: nothing was left half open (${JSON.stringify([after.status, after.bytes, after.bodyError])})`, after.ok && after.bytes === BIG_BYTES && after.sha256 === lettersSha256(0, BIG_BYTES))

    const limited = await pageCall(caller, await callerView(), overTheLimit, at(HOST_A, '/hang?slot='), CONCURRENT_FETCHES)
    check(`one read more than the origin may hold open is limit (${JSON.stringify(limited)})`, limited.extra === 'limit')
    check(`aborting the reads that held the slots ends each of them closed (${JSON.stringify(limited.settled)})`, limited.settled.length === CONCURRENT_FETCHES && limited.settled.every((how) => how === 'closed'))
    const again = await read(at(HOST_A, '/echo?after=limit'))
    check(`and the slots are free again: the next read is answered (${JSON.stringify([again.ok, again.status])})`, again.ok && again.status === 200)
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)

it('[app:orivon-fetch-sends-no-cookies-and-ignores-cors] a read sends no cookie, origin, referrer or credential, keeps no cookie the server sets, and reads a site that allows no other site to read it, where the page\'s own fetch is refused', async () => {
  await runPhase('orivon-fetch-cookies-cors', async (check) => {
    const url = at(HOST_A, '/echo')
    await setCookie(app, url, 'fromjar')
    check('the person\'s cookie for the website is in the jar', (await cookieNames(app, url)).includes('fromjar'))

    const view = await callerView()
    const fetched = await pageCall(caller, view, readAddress, `${url}?by=orivon-fetch`, null, true)
    const seen = JSON.parse(fetched.text ?? '{}') as { cookie: string | null, origin: string | null, referer: string | null, authorization: string | null }
    check(`the website was sent no cookie, origin, referrer or credential (${fetched.text ?? ''})`, fetched.ok && seen.cookie === null && seen.origin === null && seen.referer === null && seen.authorization === null)
    const request = pages.hits.filter((hit) => hit.path === '/echo?by=orivon-fetch').at(-1)
    check(`as the request the website received says too (${JSON.stringify(request?.headers)})`, request !== undefined && request.headers.cookie === undefined && request.headers.origin === undefined && request.headers.referer === undefined && request.headers.authorization === undefined)
    check(`the answer carries no set-cookie, though the website sent one (${JSON.stringify(Object.keys(fetched.headers ?? {}))})`, fetched.headers?.['set-cookie'] === undefined)
    check(`and the cookie the website set was not kept (${JSON.stringify(await cookieNames(app, url))})`, !(await cookieNames(app, url)).includes('fromserver'))

    // The website allows no other website to read it, which a page of another website meets: its own fetch is refused by the CORS check after the website has answered it, while orivon.fetch has read it.
    await clickAddressBarRetrying(chrome, at(HOST_B, '/echo?by=other-site'))
    const other = (): Page | undefined => (tabViews(app, chrome) as Page[]).find((candidate) => candidate.url() === at(HOST_B, '/echo?by=other-site'))
    check('a tab opens another website', await waitFor(() => other() !== undefined, 60_000))
    const own = await (other() as Page).evaluate(pageOwnFetch, `${url}?by=page`)
    check(`that page's own fetch of the first website is refused (${JSON.stringify(own)})`, !own.ok && own.name === 'TypeError')
    const ownHit = pages.hits.find((hit) => hit.path === '/echo?by=page')
    check(`though the website did receive it, from the other website's origin (${JSON.stringify(ownHit?.headers.origin)})`, ownHit?.headers.origin === `https://${HOST_B}:${String(pages.port)}`)
    check(`while orivon.fetch read the same website (${String(fetched.status)}), with no CORS header on the answer (${String(fetched.headers?.['access-control-allow-origin'])})`, fetched.status === 200 && fetched.headers?.['access-control-allow-origin'] === undefined)

    // The control: a tab on the same website sends the cookie, and keeps the one the website sets, so what the read left out is what a tab would have carried.
    await clickAddressBarRetrying(chrome, `${url}?by=tab`)
    const shown = (): Page | undefined => (tabViews(app, chrome) as Page[]).find((candidate) => candidate.url() === `${url}?by=tab`)
    check('a tab opens the same website', await waitFor(() => shown() !== undefined, 60_000))
    const tabHit = pages.hits.filter((hit) => hit.path === '/echo?by=tab').at(-1)
    check(`a tab sent the person's cookie (${JSON.stringify(tabHit?.headers.cookie)})`, tabHit?.headers.cookie?.includes('fromjar=1') === true)
    check('and kept the cookie the website set', await waitFor(async () => (await cookieNames(app, url)).includes('fromserver'), 20_000))
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)
