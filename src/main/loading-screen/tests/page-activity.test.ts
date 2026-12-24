import { describe, expect, it, vi } from 'vitest'
import { MAX_FILES, PageActivities } from '../page-activity.js'

const ORIGIN = 'https://bafy.ipfs.orivon'
const TAB = 7

/** A page whose document has come, at a clock the test moves. */
function page (): { pages: PageActivities, at: { now: number }, ask: (id: number, path: string, resourceType?: string) => void } {
  const at = { now: 1_000 }
  const pages = new PageActivities(() => at.now)
  pages.begin(TAB, `${ORIGIN}/`)
  pages.asked(TAB, { id: 1, url: `${ORIGIN}/`, resourceType: 'mainFrame' })
  pages.arrived(TAB)
  return { pages, at, ask: (id, path, resourceType = 'script') => { pages.asked(TAB, { id, url: path.startsWith('http') ? path : `${ORIGIN}${path}`, resourceType }) } }
}

describe('what a page asks for while it loads', () => {
  it('follows the document: not asked for, asked for, here', () => {
    const pages = new PageActivities(() => 5)
    expect(pages.now(TAB)).toBeUndefined()
    pages.begin(TAB, `${ORIGIN}/`, 'saved')
    expect(pages.now(TAB)).toEqual({ document: 'unasked', app: 'saved' })
    pages.asked(TAB, { id: 1, url: `${ORIGIN}/`, resourceType: 'mainFrame' })
    expect(pages.now(TAB)).toMatchObject({ document: 'asked' })
    pages.arrived(TAB)
    expect(pages.now(TAB)).toEqual({ document: 'in', documentAt: 5, app: 'saved' })
  })

  it('counts the files asked for, the ones that came with their bytes, and names the one waited for longest', () => {
    const { pages, at, ask } = page()
    ask(2, '/a.css')
    ask(3, '/b.js')
    ask(4, 'https://cdn.example/lib.js')
    expect(pages.now(TAB)?.files).toEqual({ asked: 3, in: 0, failed: 0, bytes: 0, waitingFor: '/a.css' })
    at.now = 2_000
    pages.ended(TAB, 2, { status: 200, bytes: 300 })
    expect(pages.now(TAB)?.files).toEqual({ asked: 3, in: 1, failed: 0, bytes: 300, waitingFor: '/b.js', lastEndedAt: 2_000 })
    pages.ended(TAB, 3, { status: 304, bytes: 0 })
    expect(pages.now(TAB)?.files?.waitingFor).toBe('cdn.example')
  })

  it('names a file by its path once the document has moved to the address it redirects to', () => {
    const pages = new PageActivities()
    pages.begin(TAB, 'https://ipfs.orivon/bafy')
    pages.asked(TAB, { id: 1, url: 'https://ipfs.orivon/bafy', resourceType: 'mainFrame' })
    pages.asked(TAB, { id: 1, url: `${ORIGIN}/`, resourceType: 'mainFrame' })
    pages.arrived(TAB)
    pages.asked(TAB, { id: 2, url: `${ORIGIN}/a.js`, resourceType: 'script' })
    expect(pages.now(TAB)?.files?.waitingFor).toBe('/a.js')
  })

  it('takes a file that is redirected for one file, at the address it was sent to', () => {
    const { pages, ask } = page()
    ask(2, 'https://cdn.example/lib')
    ask(2, 'https://cdn.example/lib@1.2/x.js')
    expect(pages.now(TAB)?.files).toMatchObject({ asked: 1, in: 0 })
    pages.ended(TAB, 2, { status: 200, bytes: 9 })
    expect(pages.now(TAB)?.files).toEqual({ asked: 1, in: 1, failed: 0, bytes: 9, lastEndedAt: 1_000 })
  })

  it('takes an address asked several questions at once for in only when the last of them is answered', () => {
    const { pages, ask } = page()
    for (const id of [2, 3, 4]) ask(id, 'https://rpc.example/', 'xhr')
    pages.ended(TAB, 2, { status: 200, bytes: 5 })
    pages.ended(TAB, 3, { status: 200, bytes: 5 })
    expect(pages.now(TAB)?.files).toMatchObject({ asked: 1, in: 0, bytes: 10, waitingFor: 'rpc.example' })
    pages.ended(TAB, 4, { status: 200, bytes: 5 })
    expect(pages.now(TAB)?.files).toMatchObject({ asked: 1, in: 1, bytes: 15 })
  })

  it('takes a file the site does not have for answered, and one the server or the network failed for failed, with why', () => {
    const { pages, ask } = page()
    ask(2, '/favicon.ico', 'image')
    pages.ended(TAB, 2, { status: 404, bytes: 0 })
    expect(pages.now(TAB)?.files).toMatchObject({ in: 1, failed: 0 })
    ask(3, '/x.js')
    pages.ended(TAB, 3, { status: 502, bytes: 10 })
    expect(pages.now(TAB)?.files).toMatchObject({ asked: 2, in: 1, failed: 1, lastFailed: { file: '/x.js', why: 'answered 502' } })
    ask(4, '/y.js')
    pages.ended(TAB, 4, { error: 'net::ERR_CONNECTION_RESET' })
    expect(pages.now(TAB)?.files?.lastFailed).toEqual({ file: '/y.js', why: 'the connection failed' })
  })

  it('counts a file asked for again once, and no longer as failed when it comes', () => {
    const { pages, ask } = page()
    ask(2, '/x.js')
    pages.ended(TAB, 2, { status: 503, bytes: 0 })
    ask(3, '/x.js')
    expect(pages.now(TAB)?.files).toMatchObject({ asked: 1, failed: 0, waitingFor: '/x.js' })
    pages.ended(TAB, 3, { status: 200, bytes: 9 })
    expect(pages.now(TAB)?.files).toEqual({ asked: 1, in: 1, failed: 0, bytes: 9, lastEndedAt: 1_000 })
  })

  it('forgets a file the page dropped or an extension refused, unless another request for it goes on', () => {
    const { pages, ask } = page()
    ask(2, '/ad.js')
    pages.ended(TAB, 2, { error: 'net::ERR_BLOCKED_BY_CLIENT' })
    expect(pages.now(TAB)).not.toHaveProperty('files')
    ask(3, '/twice.js')
    ask(4, '/twice.js')
    pages.ended(TAB, 3, { error: 'net::ERR_ABORTED' })
    expect(pages.now(TAB)?.files).toMatchObject({ asked: 1, waitingFor: '/twice.js' })
  })

  it('counts nothing the page being left asks for, nor a stream or a ping', () => {
    const pages = new PageActivities()
    pages.begin(TAB, `${ORIGIN}/`)
    pages.asked(TAB, { id: 1, url: `${ORIGIN}/`, resourceType: 'mainFrame' })
    pages.asked(TAB, { id: 2, url: 'https://old.example/poll', resourceType: 'xhr' })
    pages.arrived(TAB)
    for (const [at, resourceType] of ['media', 'webSocket', 'ping'].entries()) pages.asked(TAB, { id: 10 + at, url: `${ORIGIN}/${resourceType}`, resourceType })
    expect(pages.now(TAB)).not.toHaveProperty('files')
  })

  it('starts over at the next navigation, and hears nothing of a page it does not know', () => {
    const { pages, ask } = page()
    ask(2, '/a.js')
    pages.begin(TAB, `${ORIGIN}/`)
    pages.ended(TAB, 2, { status: 200, bytes: 5 })
    expect(pages.now(TAB)).toEqual({ document: 'unasked' })
    pages.forget(TAB)
    ask(3, '/b.js')
    expect(pages.now(TAB)).toBeUndefined()
  })

  it('follows no more than so many files of one page', () => {
    const { pages, ask } = page()
    for (let n = 0; n < MAX_FILES + 5; n++) ask(10 + n, `/${String(n)}.js`)
    expect(pages.now(TAB)?.files?.asked).toBe(MAX_FILES)
  })

  it('tells whoever listens to a page of each change to it, and of nothing else', () => {
    const { pages, ask } = page()
    const heard = vi.fn()
    const stop = pages.onChange(TAB, heard)
    ask(2, '/a.js')
    pages.asking(TAB, 'the wallet')
    pages.asking(TAB, 'the wallet')
    pages.ended(TAB, 99, { status: 200, bytes: 0 })
    pages.begin(TAB + 1, `${ORIGIN}/`)
    expect(heard).toHaveBeenCalledTimes(2)
    expect(pages.now(TAB)?.asking).toBe('the wallet')
    stop()
    ask(3, '/b.js')
    expect(heard).toHaveBeenCalledTimes(2)
  })
})
