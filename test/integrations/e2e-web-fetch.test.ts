// WEB_FETCH_0_1, the code through which an integration or a Web3site reads a public web page as text, from the real shell. The fixture of
// test/apps/integrations/page-reader/ installs one integration that declares the code in its `uses`; a page of a bare site calls it. The
// fixture websites are named hosts the browser maps to this computer, served over TLS, with a record of every request that reached them. The first
// read of each website asks the person with the address in full and sends nothing until the answer, a yes reads the page as text with nothing of the
// caller's on the request, a second read of the website asks nothing, a redirect to another website asks again, a refusal is `denied` and sends
// nothing, and an address that is this computer, a local network, not https or carries a credential is refused with no request made, whether it is
// the address asked for, the place a name leads to or the place a redirect leads to. A page built to multiply its text with nested quotes is cut and
// says so without holding the browser's main process. A Web3site that asks for the code is shown the read with the line that it can send what it sees
// out through the addresses it reads, and is asked about each website for itself: another site, or the integration, is asked again. An ordinary website, which no
// manifest was registered for, is asked in the warning style that says its code is whatever its server sends, with a second press on both buttons that accept,
// and is then asked about each website as a Web3site is.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-web-fetch.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, panelFits, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'
import { askUseTracked, openSite, readRows } from './code-support.js'
import type { AppServer } from './code-support.js'
import { callCode, startAppServer } from './use-support.js'
import type { UseOutcome } from './use-support.js'
import { ARTICLE_WORDS, BIG_BYTES, FETCH_CODE, HOST_A, HOST_B, HOST_C, HOST_INSIDE, HOST_REBIND, LEAKED_WORDS, NESTED_END, NESTED_START, READER, READER_NAME, launchReader, openProxyRoad, pointSessionAt, startProxy } from './web-fetch-support.js'
import type { Read, ReaderRun } from './web-fetch-support.js'

let run: ReaderRun

/** Without the cut the same page held the main process for 8 to 9 s on an idle machine; with it, a fraction of a second. */
const MAIN_STALL_MS = 3_000

beforeAll(async () => {
  run = await launchReader()
  await stubNativeDialogs(run.app)
}, 300_000)

afterAll(async () => {
  expect(await noNativeDialogs(run.app).catch(() => [])).toEqual([])
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const urlA = (path: string): string => run.pages.url(HOST_A, path)
const hitsOf = (host: string): string[] => run.pages.hits.filter((hit) => hit.host === host).map((hit) => hit.path)

/** The longest the main process went without answering a call of the spec's while `pending` ran: a page read on its thread holds it for as long as the page takes. */
async function longestStall (pending: Promise<unknown>): Promise<number> {
  let settled = false
  const watched = pending.finally(() => { settled = true })
  let longest = 0
  while (!settled) {
    const asked = Date.now()
    await run.app.evaluate(() => 0)
    longest = Math.max(longest, Date.now() - asked)
    await delay(25)
  }
  await watched
  return longest
}

/** Starts the read and answers the question it raises with `label`, returning what the question said and what the read came to. */
async function readAnswering (url: string, label: string): Promise<{ readonly said: Awaited<ReturnType<typeof readQuestion>>, readonly read: Read }> {
  const pending = run.read(url)
  const panel = await waitQuestion(run.app)
  const said = await readQuestion(panel)
  await answerQuestion(run.app, label)
  return { said, read: await pending }
}

it('[app:web-fetch-0-1-asks-before-the-first-read-of-a-website] the first read of a website by an integration asks the person with the address in full and names who asks, sends nothing until the answer, and keeps a yes in the profile by the integration and the website alone', async () => {
  const pending = run.read(urlA('/article'))
  const panel = await waitQuestion(run.app)
  const said = await readQuestion(panel)
  expect(said.title).toBe('Read a web page?')
  expect(said.message).toContain(READER_NAME)
  expect(said.message, 'the site that offered the integration is named beside the name it chose').toContain('https://page-reader.eth')
  expect(said.message).toContain(`https://${HOST_A}:${String(run.pages.port)}`)
  expect(said.detail, 'the address in full').toBe(urlA('/article'))
  expect(said.buttons, 'the refusal is on the left, the guarded yes on the right').toEqual(['Not now', 'Allow'])
  await delay(ABSENCE_SETTLE_MS)
  expect(run.pages.hits, 'nothing is sent while the question is open').toEqual([])
  await answerQuestion(run.app, 'Allow')
  const read = await pending
  expect(read.error).toBeNull()
  expect(read.value).toMatchObject({ url: urlA('/article'), status: 200, contentType: 'text/html; charset=utf-8', truncated: false, trust: 'untrusted' })

  const kept = JSON.parse(run.answersFile() ?? '{}') as { allowed?: Array<{ caller: string, origin: string }> }
  expect(kept.allowed?.map(({ caller, origin }) => [caller, origin])).toEqual([[READER, `https://${HOST_A}:${String(run.pages.port)}`]])
  expect(run.answersFile(), 'the file holds no address past the website').not.toContain('/article')
  expect(await run.answers()).toMatchObject({ allowed: 1, unreadable: 0, blocked: false })
}, QA_TEST_TIMEOUT_MS)

it('[app:web-fetch-0-1-reads-a-page-as-text-and-sends-nothing-of-the-caller] a yes reads the page as the text a person reads, with scripts, styles and hidden markup left out and a link written with its address, by one GET with no cookie, no credential and no header of the caller, and a second read of the same website asks nothing', async () => {
  const first = run.pages.hits.at(-1)
  expect(first).toMatchObject({ host: HOST_A, path: '/article' })
  const headers = first?.headers ?? {}
  for (const name of ['cookie', 'authorization', 'referer', 'origin', 'x-requested-with']) expect(headers[name], `no ${name} header`).toBeUndefined()
  expect(headers.accept).toMatch(/^text\/html/)

  const article = (await run.read(urlA('/article'))).value
  for (const words of ARTICLE_WORDS) expect(article?.text).toContain(words)
  expect(article?.text).toContain(`next page (https://${HOST_A}:${String(run.pages.port)}/next)`)
  expect(article?.text).not.toMatch(/Hidden from the reader|script text|display:none/)

  expect((await run.read(urlA('/plain'))).value).toMatchObject({ text: 'Plain text page.\nSecond line.', contentType: 'text/plain; charset=utf-8' })
  const second = run.pages.hits.at(-1)
  expect(second?.path).toBe('/plain')
  expect(second?.headers.cookie, 'the cookie the first answer set is not sent back').toBeUndefined()

  const moved = await run.read(urlA('/to-self'))
  expect(moved.value, 'a redirect inside the website is followed without a question').toMatchObject({ url: urlA('/article'), status: 200 })

  expect((await run.read(urlA('/image'))).value).toMatchObject({ contentType: 'image/png', text: '', truncated: false })
  const big = (await run.read(urlA('/big'))).value
  expect(big?.truncated).toBe(true)
  expect(big?.text).toHaveLength(100_000)
  expect(BIG_BYTES).toBeGreaterThan(2 * 1024 * 1024)
  expect(await run.holds(), 'the integration holds fetchText and nothing else').toEqual(['fetchText'])
}, QA_TEST_TIMEOUT_MS)

it('[app:web-fetch-0-1-asks-again-for-a-website-a-redirect-leads-to] a redirect to another website asks about that website before it is followed, shows the address it leads to, sends nothing to it until the yes, and reads its page', async () => {
  const pending = run.read(urlA('/to-b'))
  const panel = await waitQuestion(run.app)
  const said = await readQuestion(panel)
  expect(said.message).toContain(`https://${HOST_B}:${String(run.pages.port)}`)
  expect(said.detail).toBe(run.pages.url(HOST_B, '/landed'))
  await delay(ABSENCE_SETTLE_MS)
  expect(hitsOf(HOST_B), 'the other website heard nothing while the question was open').toEqual([])
  expect(hitsOf(HOST_A).at(-1)).toBe('/to-b')
  await answerQuestion(run.app, 'Allow')
  const read = await pending
  expect(read.value).toMatchObject({ url: run.pages.url(HOST_B, '/landed'), text: 'Landed on the other website.' })
  expect(hitsOf(HOST_B)).toEqual(['/landed'])
  expect((await run.read(run.pages.url(HOST_B, '/landed'))).value?.text, 'and the second website is asked about once').toBe('Landed on the other website.')
}, QA_TEST_TIMEOUT_MS)

it('[app:web-fetch-0-1-refusal-is-denied-and-sends-nothing] Not now is denied with nothing sent to the website, and the same website is then denied without asking again', async () => {
  const { read } = await readAnswering(run.pages.url(HOST_C, '/article'), 'Not now')
  expect(read).toEqual({ value: null, error: 'denied' })
  expect(hitsOf(HOST_C), 'not a request').toEqual([])
  const again = await run.read(run.pages.url(HOST_C, '/plain'))
  expect(again, 'denied with no question: the read returned while nobody answered').toEqual({ value: null, error: 'denied' })
  expect(hitsOf(HOST_C)).toEqual([])
  expect(await run.answers()).toMatchObject({ allowed: 2 })
}, QA_TEST_TIMEOUT_MS)

it('[app:web-fetch-0-1-never-reaches-this-computer-or-a-local-network] an address that names this computer or a local network, in any spelling, is not https or carries a credential is invalid with no question and no request; a name that leads inside is unavailable and nothing is sent; a redirect that leads inside is stopped before it is followed', async () => {
  const port = String(run.pages.port)
  const before = run.pages.hits.length
  for (const url of [
    `https://127.0.0.1:${port}/secret`, `https://localhost:${port}/secret`, `https://[::1]:${port}/secret`, `https://[::ffff:7f00:1]:${port}/secret`, `https://2130706433:${port}/secret`, `https://0x7f.1:${port}/secret`,
    'https://192.168.0.5/', 'https://10.1.2.3/', 'https://169.254.169.254/latest/meta-data/', 'https://[fd00::1]/',
    `http://${HOST_A}:${port}/article`, `ftp://${HOST_A}/`, `https://user:pass@${HOST_A}:${port}/article`, 'not an address'
  ]) {
    expect(await run.read(url), url).toEqual({ value: null, error: 'invalid' })
  }
  expect(run.pages.hits.length, 'none of them reached the fixture').toBe(before)

  const inside = await readAnswering(`https://${HOST_INSIDE}:${port}/secret`, 'Allow')
  expect(inside.read, 'a name the resolver sends to this computer').toEqual({ value: null, error: 'unavailable' })
  expect(run.pages.hits.length).toBe(before)

  expect(await run.read(urlA('/to-loopback'))).toEqual({ value: null, error: 'invalid' })
  expect(hitsOf(HOST_A).at(-1), 'the redirect itself was asked for').toBe('/to-loopback')
  expect(run.pages.hits.some((hit) => hit.path === '/secret'), 'and what it named never was').toBe(false)
  expect(run.pages.hits.some((hit) => hit.host === '127.0.0.1' || hit.host === 'localhost')).toBe(false)
}, QA_TEST_TIMEOUT_MS)

it('[app:web-fetch-0-1-judges-the-address-a-response-came-from] a name that was public when it was checked and then connects to this computer is read as unavailable, its response is cancelled before any of it is read, and the caller gets no word of it', async () => {
  const url = run.pages.url(HOST_REBIND, '/leak')
  const { said, read } = await readAnswering(url, 'Allow')
  expect(said.detail).toBe(url)
  expect(read, 'the same answer as a name that leads inside').toEqual({ value: null, error: 'unavailable' })
  expect(run.pages.leak.served, 'the request itself reached the listener on this computer').toBe(1)
  expect(await waitFor(() => run.pages.leak.closed === 1), 'the browser ended the answer').toBe(true)
  expect(run.pages.leak.bytes, 'an endless page was not taken to the end').toBeLessThan(64 * 1024 * 1024)
  const last = (await run.record()).at(-1)
  expect(last).toMatchObject({ caller: READER, origin: `https://${HOST_REBIND}:${String(run.pages.port)}`, outcome: 'connected-inside', bytes: 0 })
  expect(last?.status).toBeUndefined()
  expect(await run.read(url), 'asked once for the website, and refused again without asking').toEqual({ value: null, error: 'unavailable' })
  expect(run.pages.leak.served).toBe(2)
  expect(JSON.stringify(await run.record())).not.toContain(LEAKED_WORDS)
}, QA_TEST_TIMEOUT_MS)

it('[app:web-fetch-0-1-refuses-a-proxy-on-this-computer-or-a-local-network] a read while the session\'s proxy for the address is on this computer is unavailable before any request, nothing reaches the proxy or the website, and the record counts it as proxy with no address', async () => {
  const proxy = await startProxy()
  const url = urlA('/article')
  const toWebsite = (): string[] => proxy.seen.filter((target) => target.startsWith(`${HOST_A}:`))
  const before = run.pages.hits.length
  try {
    expect(await pointSessionAt(run.app, proxy.port, url), 'the session\'s proxy for the address is the fixture').toBe(`PROXY 127.0.0.1:${String(proxy.port)}`)
    expect(await run.read(url)).toEqual({ value: null, error: 'unavailable' })
    expect(toWebsite(), 'the proxy was asked for nothing').toEqual([])
    expect(run.pages.hits.length, 'and the website heard nothing').toBe(before)
    const last = (await run.record()).at(-1)
    expect(last).toMatchObject({ caller: READER, origin: `https://${HOST_A}:${String(run.pages.port)}`, outcome: 'proxy', bytes: 0 })
    expect(last?.status).toBeUndefined()
    expect(JSON.stringify(await run.record())).not.toContain(String(proxy.port))

    await openProxyRoad(run.app, true)
    expect(await run.read(url), 'with the road open the request goes to the proxy, which refuses it').toEqual({ value: null, error: 'unavailable' })
    // Twice: a tunnel the proxy refuses is asked for again by a request that can sign in to it, since the first is not told which refusal it met.
    expect(toWebsite(), 'the fixture is in the road, so its silence above was the refusal').toEqual([1, 2].map(() => `${HOST_A}:${String(run.pages.port)}`))
    expect((await run.record()).at(-1)?.outcome).not.toBe('proxy')
  } finally {
    await openProxyRoad(run.app, false)
    await pointSessionAt(run.app, undefined, url)
    await proxy.close()
  }
  expect((await run.read(urlA('/article'))).value, 'with no proxy the website is read again').toMatchObject({ status: 200, contentType: 'text/html; charset=utf-8' })
  expect(run.pages.hits.length).toBe(before + 1)
}, QA_TEST_TIMEOUT_MS)

it('[app:web-fetch-0-1-cuts-a-page-built-to-multiply-its-text] a page whose nested quotes would make the text ninety times the page is read without holding the main process, from its start, cut and marked truncated, within the call\'s deadline', async () => {
  const started = Date.now()
  const pending = run.read(urlA('/nested'))
  const stall = await longestStall(pending)
  const read = await pending
  expect(read.error).toBeNull()
  expect(read.value).toMatchObject({ url: urlA('/nested'), status: 200, contentType: 'text/html; charset=utf-8', truncated: true, trust: 'untrusted' })
  expect(read.value?.text, 'the start of the page is what the cut keeps').toContain(NESTED_START)
  expect(read.value?.text).not.toContain(NESTED_END)
  expect(read.value?.text.length).toBeLessThanOrEqual(100_000)
  expect(Date.now() - started, 'the call\'s own deadline is 60 s').toBeLessThan(60_000)
  expect(stall, 'the main process answered while the page was read').toBeLessThan(MAIN_STALL_MS)
  expect((await run.read(urlA('/article'))).value, 'and the next read is answered').toMatchObject({ status: 200, truncated: false })
}, QA_TEST_TIMEOUT_MS)

it('[app:web-fetch-0-1-keeps-a-record-without-content] each read is recorded by caller, website, outcome and size, and neither the record nor the file of answers holds a word of a page or an address past the website', async () => {
  const record = await run.record()
  expect(record.map((entry) => entry.outcome)).toEqual(expect.arrayContaining(['read', 'denied', 'not-public', 'not-https', 'credentials', 'inside', 'connected-inside', 'proxy', 'bad-address']))
  const reads = record.filter((entry) => entry.outcome === 'read')
  expect(reads.every((entry) => entry.caller === READER && entry.status !== undefined)).toBe(true)
  expect(reads.filter((entry) => entry.bytes === 0), 'only the page that is not text, whose body is not taken off the network').toHaveLength(1)
  expect(reads.some((entry) => entry.bytes >= 2 * 1024 * 1024), 'the large page was read to the bound and no further').toBe(true)
  expect(Object.keys(record[0] ?? {}).sort()).toEqual(['at', 'bytes', 'caller', 'origin', 'outcome', 'status'])
  const everything = JSON.stringify([record, await run.answers(), run.answersFile()])
  expect(everything).not.toMatch(/Body of the article|Plain text page|Landed on|secret|article|metadata/)
  expect(await run.answers()).toMatchObject({ allowed: 4 })
}, QA_TEST_TIMEOUT_MS)

// Last: a site that asks is opened in the tab in front, and the pages before it are gone from it.
const SENDS_OUT = 'Can send what it sees out through the addresses of web pages it reads'
const originA = (): string => `https://${HOST_A}:${String(run.pages.port)}`

/** The question of `orivon.use` for the code, answered with `label`; resolves with the rows it showed and what the page got. */
async function allowTheCode (site: AppServer, view: Page): Promise<{ readonly rows: Awaited<ReturnType<typeof readRows>>, readonly outcome: UseOutcome }> {
  const asked = askUseTracked(site, view, [FETCH_CODE])
  const panel = await waitQuestion(run.app)
  const rows = await readRows(panel)
  const said = await readQuestion(panel)
  expect(said.warning, 'a registered Web3site\'s question has no website warning').toBe(false)
  expect(said.detail).toBe('')
  expect(asked.settled(), 'the page waits for the person').toBe(false)
  await answerQuestion(run.app, 'Allow on this site')
  return { rows, outcome: await asked.outcome }
}

it('[app:web-fetch-0-1-is-offered-to-a-site-and-read-by-it] a Web3site that asks for WEB_FETCH_0_1 is shown the read, with the line that it can send what it sees out through the addresses it reads, is given a handle after Allow, and its first read of a website asks naming the site and the address in full, sends nothing until the answer, and reads the page as text with nothing of the site on the request', async () => {
  const { site, view } = await openSite(run.app, run.chrome, 'page-site')
  try {
    const { rows, outcome } = await allowTheCode(site, view)
    expect(rows.map((row) => row.words)).toEqual(['Read web pages as text'])
    expect(rows[0]?.detail, 'the row says what the group can send out, first').toMatch(new RegExp(`^${SENDS_OUT}`))
    expect(outcome).toEqual({ handles: [{ code: FETCH_CODE, functions: ['fetchText'] }] })

    const before = hitsOf(HOST_A).length
    const pending = callCode(site, view, FETCH_CODE, 'fetchText', [urlA('/article')])
    const panel = await waitQuestion(run.app)
    const said = await readQuestion(panel)
    expect(said.title).toBe('Read a web page?')
    expect(said.message, 'the site is named by its origin, and no integration is').toContain(site.origin)
    expect(said.message).not.toMatch(/ntegration/)
    expect(said.message).toContain(originA())
    expect(said.detail, 'the address in full').toBe(urlA('/article'))
    await delay(ABSENCE_SETTLE_MS)
    expect(hitsOf(HOST_A).length, 'nothing is sent while the question is open').toBe(before)
    await answerQuestion(run.app, 'Allow')
    const read = await pending
    expect(read).toMatchObject({ value: { url: urlA('/article'), status: 200, trust: 'untrusted', truncated: false } })
    for (const words of ARTICLE_WORDS) expect((read as { value: { text: string } }).value.text).toContain(words)
    const hit = run.pages.hits.at(-1)
    expect(hit).toMatchObject({ host: HOST_A, path: '/article' })
    for (const name of ['cookie', 'authorization', 'referer', 'origin', 'x-requested-with']) expect(hit?.headers[name], `no ${name} header`).toBeUndefined()
    expect(JSON.stringify(hit?.headers), 'nothing of the site is on the request').not.toContain(new URL(site.origin).host)

    const again = await callCode(site, view, FETCH_CODE, 'fetchText', [urlA('/plain')])
    expect(again, 'a second read of the website asks nothing').toMatchObject({ value: { text: 'Plain text page.\nSecond line.' } })
    expect((await run.record()).at(-1), 'the record names the site, and the website, never an address past it').toMatchObject({ caller: site.origin, origin: originA(), outcome: 'read' })
    expect(JSON.stringify(await run.record())).not.toContain('/plain')
    const kept = JSON.parse(run.answersFile() ?? '{}') as { allowed?: Array<{ caller: string, origin: string }> }
    expect(kept.allowed?.map(({ caller, origin }) => `${caller} ${origin}`), 'the yes is kept by the site and the website').toContain(`${site.origin} ${originA()}`)
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:web-fetch-0-1-asks-a-site-for-itself] a second site that asks for the code is asked again for a website the first site and the integration were allowed, and a no is denied with nothing sent and kept for that site alone', async () => {
  const { site, view } = await openSite(run.app, run.chrome, 'page-site-two')
  try {
    const { outcome } = await allowTheCode(site, view)
    expect(outcome).toEqual({ handles: [{ code: FETCH_CODE, functions: ['fetchText'] }] })

    const before = hitsOf(HOST_A).length
    const pending = callCode(site, view, FETCH_CODE, 'fetchText', [urlA('/article')])
    const panel = await waitQuestion(run.app)
    const said = await readQuestion(panel)
    expect(said.message, 'it asks, naming this site, though the website is allowed to others').toContain(site.origin)
    await delay(ABSENCE_SETTLE_MS)
    expect(hitsOf(HOST_A).length).toBe(before)
    await answerQuestion(run.app, 'Not now')
    expect(await pending).toEqual({ error: 'denied' })
    expect(hitsOf(HOST_A).length, 'a no sends nothing').toBe(before)
    expect(await callCode(site, view, FETCH_CODE, 'fetchText', [urlA('/plain')]), 'and the same website is denied without a question for the run').toEqual({ error: 'denied' })
    expect(hitsOf(HOST_A).length).toBe(before)

    const other = callCode(site, view, FETCH_CODE, 'fetchText', [run.pages.url(HOST_B, '/landed')])
    const next = await readQuestion(await waitQuestion(run.app))
    expect(next.message, 'another website is asked about on its own').toContain(`https://${HOST_B}:${String(run.pages.port)}`)
    await answerQuestion(run.app, 'Allow')
    expect(await other).toMatchObject({ value: { text: 'Landed on the other website.' } })
    const kept = JSON.parse(run.answersFile() ?? '{}') as { allowed?: Array<{ caller: string, origin: string }> }
    const mine = (kept.allowed ?? []).filter(({ caller }) => caller === site.origin).map(({ origin }) => origin)
    expect(mine, 'the yes is this site\'s and the no was not kept in the file').toEqual([`https://${HOST_B}:${String(run.pages.port)}`])
    expect((kept.allowed ?? []).some(({ caller }) => caller === READER), 'the integration\'s yes is still the integration\'s').toBe(true)
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:web-fetch-0-1-refuse-all-ends-a-sites-questions-for-the-run] Refuse all on a site\'s question about a website turns down that website and every other the site asks about, with no question and nothing sent, while a website the site was allowed is still read, the site\'s grant and another site\'s questions are untouched, nothing is written to the profile, and the report counts it', async () => {
  const before = (await run.answers()).refusedAll
  const { site, view } = await openSite(run.app, run.chrome, 'page-site-three')
  try {
    await allowTheCode(site, view)
    const allowed = callCode(site, view, FETCH_CODE, 'fetchText', [urlA('/article')])
    await waitQuestion(run.app)
    await answerQuestion(run.app, 'Allow')
    expect(await allowed).toMatchObject({ value: { status: 200 } })

    const hitsB = hitsOf(HOST_B).length
    const pending = callCode(site, view, FETCH_CODE, 'fetchText', [run.pages.url(HOST_B, '/landed')])
    const panel = await waitQuestion(run.app)
    const said = await readQuestion(panel)
    expect(said.buttons, 'Not now is the way out on the left, Allow is the main answer, Refuse all is the third').toEqual(['Not now', 'Allow', 'Refuse all'])
    expect(said.facts, 'the question says what the third answer does').toEqual(['Refuse all: turns down every other website this site asks about, until Orivon closes'])
    expect(said.warning).toBe(false)
    expect((await panelFits(panel)).fits).toBe(true)
    await delay(ABSENCE_SETTLE_MS)
    expect(hitsOf(HOST_B).length, 'nothing is sent while the question is open').toBe(hitsB)
    await answerQuestion(run.app, 'Refuse all')
    expect(await pending, 'the website it was pressed on is denied').toEqual({ error: 'denied' })

    expect(await callCode(site, view, FETCH_CODE, 'fetchText', [run.pages.url(HOST_C, '/article')]), 'another website is denied at once').toEqual({ error: 'denied' })
    expect(await questionGone(run.app), 'and no question was drawn for it').toBe(true)
    expect(await callCode(site, view, FETCH_CODE, 'fetchText', [run.pages.url(HOST_B, '/landed')]), 'the website it was pressed on stays denied').toEqual({ error: 'denied' })
    expect(await questionGone(run.app)).toBe(true)
    expect(hitsOf(HOST_B).length, 'nothing reached either website').toBe(hitsB)
    expect(hitsOf(HOST_C), 'and the other website heard nothing').toEqual([])

    expect(await callCode(site, view, FETCH_CODE, 'fetchText', [urlA('/plain')]), 'the website the site was allowed is still read, so its grant stands').toMatchObject({ value: { text: 'Plain text page.\nSecond line.' } })

    const kept = JSON.parse(run.answersFile() ?? '{}') as { allowed?: Array<{ caller: string, origin: string }> }
    expect((kept.allowed ?? []).filter(({ caller }) => caller === site.origin).map(({ origin }) => origin), 'the file holds the Allow and nothing of the refusal').toEqual([originA()])
    expect(run.answersFile()).not.toMatch(/refus|deny|denied/i)
    const counts = await run.answers()
    expect(counts.refusedAll, 'the report counts the refusal').toBe(before + 1)
    expect(JSON.stringify(counts), 'and names neither the site nor a website').not.toContain('http')
  } finally {
    await site.close()
  }

  const other = await openSite(run.app, run.chrome, 'page-site-four')
  try {
    await allowTheCode(other.site, other.view)
    const asked = callCode(other.site, other.view, FETCH_CODE, 'fetchText', [run.pages.url(HOST_B, '/landed')])
    const next = await readQuestion(await waitQuestion(run.app))
    expect(next.message, 'another site is asked about the website, naming itself').toContain(other.site.origin)
    expect(next.buttons).toEqual(['Not now', 'Allow', 'Refuse all'])
    await answerQuestion(run.app, 'Not now')
    expect(await asked, 'Not now refuses this website alone').toEqual({ error: 'denied' })
    expect((await run.answers()).refusedAll).toBe(before + 1)
  } finally {
    await other.site.close()
  }
}, QA_TEST_TIMEOUT_MS)

/** Presses the button with this label once, as a person does, and leaves the panel to say whether that was enough. */
async function pressOnce (panel: Page, label: string): Promise<void> {
  await panel.waitForSelector('.q:not(.arming)')
  const button = panel.locator(`.q .btn-row .btn:text-is("${label}")`).first()
  await button.hover()
  await button.click()
}

it('[app:web-fetch-0-1-warns-a-website-that-asks-for-it] an ordinary website, one no manifest was registered for, that asks for WEB_FETCH_0_1 is asked in the warning style, told that its code is whatever its server sends and that it can read other websites\' pages through this computer, needs a second press on both buttons that accept, is given a handle after Allow, and its first read of a website still asks naming the website, sending nothing until the answer', async () => {
  const site = await startAppServer()
  const view = await visit(run.app, run.chrome, `${site.origin}/`)
  try {
    const before = hitsOf(HOST_A).length
    const asked = askUseTracked(site, view, [FETCH_CODE])
    const panel = await waitQuestion(run.app)
    const said = await readQuestion(panel)
    expect(said.warning, 'drawn in the warning style').toBe(true)
    expect(said.message).toContain('ordinary website, not a Web3site')
    expect(said.detail).toContain('whatever its server sends')
    expect(said.detail).toContain('other websites\' pages through this computer')
    expect(`${said.message} ${said.detail}`, 'nothing that vouches for a Web3site\'s content').not.toMatch(/\b(safe|trusted|audited|vetted)\b/i)
    expect(said.buttons).toEqual(['Not now', 'Only this time', 'Allow on this site'])
    expect(said.doubleNote).toMatch(/Only this time or Allow on this site twice/)
    const rows = await readRows(panel)
    expect(rows.map((row) => row.words)).toEqual(['Read web pages as text'])
    expect(rows[0]?.detail, 'the row still says what the group can send out').toMatch(new RegExp(`^${SENDS_OUT}`))
    expect((await panelFits(panel)).fits, 'the longer question still fits the panel').toBe(true)

    await pressOnce(panel, 'Allow on this site')
    expect(asked.settled(), 'one press is not an answer').toBe(false)
    expect((await readQuestion(panel)).buttons, 'and the question is still there').toHaveLength(3)
    await answerQuestion(run.app, 'Allow on this site')
    expect(await asked.outcome).toEqual({ handles: [{ code: FETCH_CODE, functions: ['fetchText'] }] })

    const pending = callCode(site, view, FETCH_CODE, 'fetchText', [urlA('/article')])
    const next = await readQuestion(await waitQuestion(run.app))
    expect(next.title).toBe('Read a web page?')
    expect(next.message, 'the website is named by its origin').toContain(site.origin)
    expect(next.warning, 'the question about a website is the one every caller gets').toBe(false)
    expect(next.detail, 'the address in full').toBe(urlA('/article'))
    await delay(ABSENCE_SETTLE_MS)
    expect(hitsOf(HOST_A).length, 'nothing is sent while the question is open').toBe(before)
    await answerQuestion(run.app, 'Allow')
    expect(await pending).toMatchObject({ value: { url: urlA('/article'), status: 200, trust: 'untrusted' } })
    const hit = run.pages.hits.at(-1)
    for (const name of ['cookie', 'authorization', 'referer', 'origin', 'x-requested-with']) expect(hit?.headers[name], `no ${name} header`).toBeUndefined()
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)
