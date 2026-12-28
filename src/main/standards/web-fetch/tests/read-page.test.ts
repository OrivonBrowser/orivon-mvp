import { describe, expect, it } from 'vitest'
import { ConnectedInside, ProxyInside, ReachRefused } from '../../../route/public-read/connection-watch.js'
import { MAX_PAGE_BYTES, MAX_PAGE_TEXT, MAX_REDIRECTS } from '../limits.js'
import { LONE_SURROGATE } from '../page-text.js'
import { PageFailure, readPage } from '../read-page.js'
import type { FakeWeb } from './page-support.js'
import { endlessBody, fakeWeb } from './page-support.js'

const never = new AbortController().signal
const PAGE = 'https://pages.example/article'
const html = (body: string, title = 'A title'): string => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`

async function failureOf (web: FakeWeb, url: unknown, signal: AbortSignal = never): Promise<PageFailure> {
  try {
    await readPage(url, web.host, signal)
  } catch (error) {
    if (error instanceof PageFailure) return error
    throw error
  }
  throw new Error('the read did not fail')
}

describe('reading a page', () => {
  it('answers the address, status, type and text of the page, marked untrusted', async () => {
    const web = fakeWeb()
    web.serve(PAGE, { body: html('<h1>Heading</h1><p>First paragraph.</p><p>Second <a href="/more">link</a>.</p>') })
    const read = await readPage(PAGE, web.host, never)
    expect(read.answer).toMatchObject({ url: PAGE, status: 200, contentType: 'text/html; charset=utf-8', truncated: false, trust: 'untrusted' })
    expect(read.answer.text).toContain('Heading')
    expect(read.answer.text).toContain('First paragraph.')
    expect(read.answer.text).toContain('link (https://pages.example/more)')
    expect(read.origin).toBe('https://pages.example')
  })

  it('sends one GET and nothing the caller chose: no cookie, no credential, no body, only the fixed accept header', async () => {
    const web = fakeWeb()
    web.serve(PAGE, { body: html('<p>x</p>') })
    await readPage(PAGE, web.host, never)
    expect(web.sent).toHaveLength(1)
    const { init } = web.sent[0]!
    expect(init).toMatchObject({ method: 'GET', redirect: 'manual', credentials: 'omit' })
    expect(init.body).toBeUndefined()
    expect(Object.keys(init.headers as Record<string, string>)).toEqual(['accept'])
  })

  it('sends nothing at all when the person does not allow the website, and says denied', async () => {
    const web = fakeWeb()
    web.say('https://pages.example', false)
    web.serve(PAGE, { body: 'x' })
    const failure = await failureOf(web, PAGE)
    expect(failure).toMatchObject({ code: 'denied', outcome: 'denied', origin: 'https://pages.example' })
    expect(web.sent).toEqual([])
  })

  it('asks before it looks the name up, so a refusal reveals nothing about the name', async () => {
    const web = fakeWeb()
    web.say('https://pages.example', false)
    await failureOf(web, PAGE)
    expect(web.looked).toEqual([])
  })

  it('refuses an address that is wrong as written before it asks anyone', async () => {
    const web = fakeWeb()
    for (const [text, outcome] of [['http://pages.example/', 'not-https'], ['https://127.0.0.1/', 'not-public'], ['https://u:p@pages.example/', 'credentials'], ['nonsense', 'bad-address']] as const) {
      expect(await failureOf(web, text), text).toMatchObject({ code: 'invalid', outcome })
    }
    expect(web.asked).toEqual([])
    expect(web.sent).toEqual([])
  })

  it('answers unavailable, not invalid, for a name that resolves inside or not at all, and sends nothing', async () => {
    const web = fakeWeb()
    web.resolve('nas.example', ['192.168.1.20'])
    web.resolve('gone.example', new Error('ENOTFOUND'))
    web.resolve('empty.example', [])
    web.resolve('mixed.example', ['93.184.216.34', '127.0.0.1'])
    expect(await failureOf(web, 'https://nas.example/')).toMatchObject({ code: 'unavailable', outcome: 'inside' })
    expect(await failureOf(web, 'https://gone.example/')).toMatchObject({ code: 'unavailable', outcome: 'unresolved' })
    expect(await failureOf(web, 'https://empty.example/')).toMatchObject({ code: 'unavailable' })
    expect(await failureOf(web, 'https://mixed.example/')).toMatchObject({ code: 'unavailable', outcome: 'inside' })
    expect(web.sent).toEqual([])
  })

  it('reads the second hop of a name that changes its answer, so a lookup that was public once does not carry over', async () => {
    const web = fakeWeb()
    web.serve(PAGE, { status: 302, headers: { location: 'https://pages.example/next' } })
    web.serve('https://pages.example/next', { body: html('<p>there</p>') })
    let calls = 0
    web.resolve('pages.example', () => { calls += 1; return calls === 1 ? ['93.184.216.34'] : ['10.0.0.1'] })
    expect(await failureOf(web, PAGE)).toMatchObject({ code: 'unavailable', outcome: 'inside' })
    expect(web.sent.map((sent) => sent.url)).toEqual([PAGE])
  })

  it('answers unavailable, with the outcome the record keeps, when the response came from inside though the name was public when it was checked, and reads nothing of it', async () => {
    const web = fakeWeb()
    web.serve(PAGE, new ConnectedInside('connected-inside'))
    expect(await failureOf(web, PAGE)).toMatchObject({ code: 'unavailable', outcome: 'connected-inside', origin: 'https://pages.example' })
    web.serve(PAGE, new ConnectedInside('unobserved'))
    expect(await failureOf(web, PAGE)).toMatchObject({ code: 'unavailable', outcome: 'unobserved' })
    expect(web.sent).toHaveLength(2)
  })

  it('answers unavailable, with the outcome the record keeps, when the proxy the request would leave by is inside, and a redirect leaves by the proxy of its own address', async () => {
    const web = fakeWeb()
    web.serve(PAGE, new ProxyInside())
    expect(await failureOf(web, PAGE)).toMatchObject({ code: 'unavailable', outcome: 'proxy', origin: 'https://pages.example' })
    web.serve(PAGE, { status: 302, headers: { location: 'https://elsewhere.example/x' } })
    web.serve('https://elsewhere.example/x', new ProxyInside())
    expect(await failureOf(web, PAGE)).toMatchObject({ code: 'unavailable', outcome: 'proxy', origin: 'https://elsewhere.example' })
  })

  it('answers unavailable, with the outcome the record keeps, when the road refused the name before any request, as the check of the name does', async () => {
    const web = fakeWeb()
    web.serve(PAGE, new ReachRefused('inside'))
    expect(await failureOf(web, PAGE)).toMatchObject({ code: 'unavailable', outcome: 'inside', origin: 'https://pages.example' })
    web.serve(PAGE, new ReachRefused('unresolved'))
    expect(await failureOf(web, PAGE)).toMatchObject({ code: 'unavailable', outcome: 'unresolved' })
  })

  it('stops at a redirect whose next website answered from inside, and goes no further', async () => {
    const web = fakeWeb()
    web.serve(PAGE, { status: 302, headers: { location: 'https://elsewhere.example/x' } })
    web.serve('https://elsewhere.example/x', new ConnectedInside('connected-inside'))
    expect(await failureOf(web, PAGE)).toMatchObject({ code: 'unavailable', outcome: 'connected-inside', origin: 'https://elsewhere.example' })
    expect(web.sent.map((sent) => sent.url)).toEqual([PAGE, 'https://elsewhere.example/x'])
  })

  describe('redirects', () => {
    it('follows a redirect inside the website without asking again, and answers the address it ended at', async () => {
      const web = fakeWeb()
      web.serve(PAGE, { status: 301, headers: { location: '/moved' } })
      web.serve('https://pages.example/moved', { body: html('<p>moved</p>') })
      const read = await readPage(PAGE, web.host, never)
      expect(read.answer.url).toBe('https://pages.example/moved')
      expect(read.answer.text).toContain('moved')
      expect(web.asked).toEqual([PAGE, 'https://pages.example/moved'].map((url) => url))
      expect(web.sent.map((sent) => sent.url)).toEqual([PAGE, 'https://pages.example/moved'])
    })

    it('asks about a website it is redirected to, and sends nothing to it when the person says no', async () => {
      const web = fakeWeb()
      web.say('https://elsewhere.example', false)
      web.serve(PAGE, { status: 302, headers: { location: 'https://elsewhere.example/x' } })
      web.serve('https://elsewhere.example/x', { body: 'secret' })
      const failure = await failureOf(web, PAGE)
      expect(failure).toMatchObject({ code: 'denied', origin: 'https://elsewhere.example' })
      expect(web.sent.map((sent) => sent.url)).toEqual([PAGE])
    })

    it('refuses a redirect that leads to this computer, a local network or a cleartext address, by any spelling, before sending to it', async () => {
      for (const target of ['https://127.0.0.1/admin', 'https://localhost/', 'https://[::1]/', 'https://192.168.0.1/', 'https://169.254.169.254/latest/meta-data/', 'http://pages.example/plain', 'https://2130706433/', '//10.1.2.3/']) {
        const web = fakeWeb()
        web.serve(PAGE, { status: 307, headers: { location: target } })
        const failure = await failureOf(web, PAGE)
        expect(failure.code, target).toBe('invalid')
        expect(web.sent.map((sent) => sent.url), target).toEqual([PAGE])
      }
    })

    it('refuses a redirect to a name that resolves inside', async () => {
      const web = fakeWeb()
      web.resolve('intranet.example', ['172.16.5.5'])
      web.serve(PAGE, { status: 302, headers: { location: 'https://intranet.example/' } })
      expect(await failureOf(web, PAGE)).toMatchObject({ code: 'unavailable', outcome: 'inside' })
      expect(web.sent).toHaveLength(1)
    })

    it('follows at most the bound number of redirects', async () => {
      const web = fakeWeb()
      for (let hop = 0; hop <= MAX_REDIRECTS + 1; hop++) web.serve(`https://pages.example/${String(hop)}`, { status: 302, headers: { location: `/${String(hop + 1)}` } })
      expect(await failureOf(web, 'https://pages.example/0')).toMatchObject({ code: 'unavailable', outcome: 'redirects' })
      expect(web.sent).toHaveLength(MAX_REDIRECTS + 1)
      const within = fakeWeb()
      for (let hop = 0; hop < MAX_REDIRECTS; hop++) within.serve(`https://pages.example/${String(hop)}`, { status: 302, headers: { location: `/${String(hop + 1)}` } })
      within.serve(`https://pages.example/${String(MAX_REDIRECTS)}`, { body: 'end', headers: { 'content-type': 'text/plain' } })
      expect((await readPage('https://pages.example/0', within.host, never)).answer.text).toBe('end')
    })

    it('answers a redirect that names no place as the page it is', async () => {
      const web = fakeWeb()
      web.serve(PAGE, { status: 302, headers: { 'content-type': 'text/plain' }, body: 'Found' })
      const read = await readPage(PAGE, web.host, never)
      expect(read.answer).toMatchObject({ status: 302, text: 'Found' })
    })
  })

  describe('the page as text', () => {
    it('keeps a plain text page as it is, and reads json and xml as text too', async () => {
      const web = fakeWeb()
      web.serve('https://pages.example/a.txt', { headers: { 'content-type': 'text/plain' }, body: 'line one\r\nline two' })
      web.serve('https://pages.example/a.json', { headers: { 'content-type': 'application/json' }, body: '{"a":1}' })
      web.serve('https://pages.example/a.xml', { headers: { 'content-type': 'application/atom+xml' }, body: '<feed/>' })
      expect((await readPage('https://pages.example/a.txt', web.host, never)).answer.text).toBe('line one\nline two')
      expect((await readPage('https://pages.example/a.json', web.host, never)).answer.text).toBe('{"a":1}')
      expect((await readPage('https://pages.example/a.xml', web.host, never)).answer.text).toBe('<feed/>')
    })

    it('answers an empty text for a type that is not text, and reads none of the body', async () => {
      const web = fakeWeb()
      let pulled = 0
      web.serve('https://pages.example/a.png', { headers: { 'content-type': 'image/png' }, body: () => new ReadableStream<Uint8Array>({ pull (controller) { pulled += 1; controller.enqueue(new Uint8Array(10)) } }) })
      web.serve('https://pages.example/a.pdf', { headers: { 'content-type': 'application/pdf' }, body: '%PDF' })
      web.serve('https://pages.example/none', { headers: {}, body: new TextEncoder().encode('no type') })
      expect((await readPage('https://pages.example/a.png', web.host, never)).answer).toMatchObject({ contentType: 'image/png', text: '', truncated: false })
      expect(pulled).toBeLessThanOrEqual(1)
      expect((await readPage('https://pages.example/a.pdf', web.host, never)).answer.text).toBe('')
      expect((await readPage('https://pages.example/none', web.host, never)).answer.text).toBe('')
    })

    it('reads a character set the response names, in its header or near the top of the markup', async () => {
      const web = fakeWeb()
      const latin = new Uint8Array([0x63, 0x61, 0x66, 0xe9])
      web.serve('https://pages.example/h', { headers: { 'content-type': 'text/plain; charset=iso-8859-1' }, body: latin })
      web.serve('https://pages.example/m', { headers: { 'content-type': 'text/html' }, body: new Uint8Array([...new TextEncoder().encode('<html><head><meta charset="iso-8859-1"></head><body>'), ...latin, ...new TextEncoder().encode('</body></html>')]) })
      web.serve('https://pages.example/bad', { headers: { 'content-type': 'text/plain; charset=nonsense-9' }, body: 'plain' })
      expect((await readPage('https://pages.example/h', web.host, never)).answer.text).toBe('café')
      expect((await readPage('https://pages.example/m', web.host, never)).answer.text).toBe('café')
      expect((await readPage('https://pages.example/bad', web.host, never)).answer.text).toBe('plain')
    })

    it('answers the status of a page that is not found, with its text', async () => {
      const web = fakeWeb()
      web.serve(PAGE, { status: 404, body: html('<p>Nothing here</p>') })
      expect((await readPage(PAGE, web.host, never)).answer).toMatchObject({ status: 404 })
    })

    it('cuts what it reads at the byte bound, takes no more from the network, and says it was cut', async () => {
      const web = fakeWeb()
      let pulls = 0
      const chunk = new Uint8Array(64 * 1024).fill(0x61)
      web.serve(PAGE, { headers: { 'content-type': 'text/plain' }, body: () => new ReadableStream<Uint8Array>({ pull (controller) { pulls += 1; controller.enqueue(chunk) } }) })
      const read = await readPage(PAGE, web.host, never)
      expect(read.bytes).toBe(MAX_PAGE_BYTES)
      expect(read.answer.truncated).toBe(true)
      expect(read.answer.text.length).toBe(MAX_PAGE_TEXT)
      expect(pulls).toBeLessThan(MAX_PAGE_BYTES / chunk.length + 4)
    })

    it('does not call a page truncated when it fits', async () => {
      const web = fakeWeb()
      web.serve(PAGE, { headers: { 'content-type': 'application/ld+json' }, body: new Uint8Array(100).fill(0x61) })
      expect((await readPage(PAGE, web.host, never)).answer.truncated).toBe(false)
    })

    it('cuts the text at the character bound and says so, without splitting a pair', async () => {
      const web = fakeWeb()
      web.serve(PAGE, { headers: { 'content-type': 'text/plain' }, body: `${'a'.repeat(MAX_PAGE_TEXT - 1)}😀tail` })
      const read = await readPage(PAGE, web.host, never)
      expect(read.answer.truncated).toBe(true)
      expect(read.answer.text).toBe('a'.repeat(MAX_PAGE_TEXT - 1))
      expect(LONE_SURROGATE.test(read.answer.text)).toBe(false)
    })

    it('does not read a body that never ends past the bound, even with the deadline far away', async () => {
      const web = fakeWeb()
      web.serve(PAGE, { headers: { 'content-type': 'text/plain' }, body: endlessBody(new Uint8Array(1024 * 1024).fill(0x62)) })
      expect((await readPage(PAGE, web.host, never)).bytes).toBe(MAX_PAGE_BYTES)
    })
  })

  describe('failures of the request', () => {
    it('answers unavailable when the connection fails, and timeout when the deadline ended it', async () => {
      const web = fakeWeb()
      web.serve(PAGE, new Error('net::ERR_CONNECTION_REFUSED'))
      expect(await failureOf(web, PAGE)).toMatchObject({ code: 'unavailable', outcome: 'unreachable' })
      const late = AbortSignal.abort(new DOMException('timed out', 'TimeoutError'))
      expect(await failureOf(web, PAGE, late)).toMatchObject({ code: 'timeout', outcome: 'timeout' })
      const gone = AbortSignal.abort(new Error('the asker left'))
      expect(await failureOf(web, PAGE, gone)).toMatchObject({ code: 'unavailable', outcome: 'cancelled' })
    })

    it('answers unavailable when the body breaks while it is read', async () => {
      const web = fakeWeb()
      web.serve(PAGE, { headers: { 'content-type': 'text/plain' }, body: () => new ReadableStream<Uint8Array>({ pull (controller) { controller.error(new Error('reset')) } }) })
      expect(await failureOf(web, PAGE)).toMatchObject({ code: 'unavailable', outcome: 'unreachable' })
    })
  })
})
