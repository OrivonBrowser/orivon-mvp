import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { WaitingPages } from '../waiting-pages.js'

const SITE = 'https://site.eth/'

// The verifier serves a `.eth` name while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

function tab (loading = true): { loading: boolean, dead: boolean, isDestroyed: () => boolean, isLoading: () => boolean, reload: Mock<() => void> } {
  const contents = { loading, dead: false, isDestroyed: () => contents.dead, isLoading: () => contents.loading, reload: vi.fn<() => void>() }
  return contents
}

describe('the tabs that wait for a page of the verifier\'s', () => {
  it('are those that asked and still load, the last first', () => {
    const pages = new WaitingPages<ReturnType<typeof tab>>()
    const [one, two] = [tab(), tab()]
    pages.requested(one)
    pages.requested(two)
    expect(pages.waiting()).toEqual([two, one])
    pages.requested(one)
    expect(pages.waiting()).toEqual([one, two])
    one.loading = false
    expect(pages.waiting(), 'one the person stopped shows the page before').toEqual([two])
    two.dead = true
    expect(pages.waiting()).toEqual([])
  })

  it('include one left at the page that says it could not be checked now, which loads again when told to', () => {
    const pages = new WaitingPages<ReturnType<typeof tab>>()
    const [failed, loading] = [tab(), tab()]
    for (const contents of [failed, loading]) pages.requested(contents)
    const told = vi.fn()
    pages.onCommitted(told)
    failed.loading = false
    pages.committed(failed, SITE, 503)
    expect(told).toHaveBeenCalledWith(failed, true)
    expect(pages.waiting()).toEqual([loading, failed])
    pages.reloadFailed()
    expect(failed.reload).toHaveBeenCalledOnce()
    expect(loading.reload).not.toHaveBeenCalled()
  })

  it.each([[SITE, 200], [SITE, 404], ['https://news.example/', 503], ['orivon://newtab/', 0]])('leave out one that shows %s with %i, and say it waits no more', (url, status) => {
    const pages = new WaitingPages<ReturnType<typeof tab>>()
    const contents = tab()
    const left = vi.fn()
    pages.onCommitted(left)
    pages.requested(contents)
    pages.committed(contents, url, status)
    expect(pages.waiting()).toEqual([])
    expect(left).toHaveBeenCalledWith(contents, false)
    pages.reloadFailed()
    expect(contents.reload).not.toHaveBeenCalled()
  })

  it('forget one that is gone', () => {
    const pages = new WaitingPages<ReturnType<typeof tab>>()
    const [gone, here] = [tab(), tab()]
    pages.requested(gone)
    pages.committed(gone, SITE, 502)
    gone.dead = true
    pages.requested(here)
    expect(pages.waiting()).toEqual([here])
    gone.dead = false
    expect(pages.waiting(), 'it was let go, not only passed over').toEqual([here])
  })
})
