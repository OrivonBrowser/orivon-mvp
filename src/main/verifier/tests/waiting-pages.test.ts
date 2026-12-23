import { describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { WaitingPages } from '../waiting-pages.js'

const SITE = 'https://site.eth/'

function tab (id: number, loading = true): { id: number, loading: boolean, dead: boolean, isDestroyed: () => boolean, isLoading: () => boolean, reload: Mock<() => void> } {
  const contents = { id, loading, dead: false, isDestroyed: () => contents.dead, isLoading: () => contents.loading, reload: vi.fn<() => void>() }
  return contents
}

describe('the tabs that wait for a page of the verifier\'s', () => {
  it('are those that asked and still load, the last first', () => {
    const pages = new WaitingPages<ReturnType<typeof tab>>()
    const [one, two, other] = [tab(1), tab(2), tab(3)]
    for (const contents of [one, two, other]) pages.created(contents)
    pages.requested(1)
    pages.requested(2)
    pages.requested(undefined)
    expect(pages.waiting()).toEqual([two, one])
    pages.requested(1)
    expect(pages.waiting()).toEqual([one, two])
    one.loading = false
    expect(pages.waiting(), 'one the person stopped shows the page before').toEqual([two])
    two.dead = true
    expect(pages.waiting()).toEqual([])
  })

  it('include one left at the page that says it could not be checked now, which loads again when told to', () => {
    const pages = new WaitingPages<ReturnType<typeof tab>>()
    const [failed, loading] = [tab(1), tab(2)]
    for (const contents of [failed, loading]) { pages.created(contents); pages.requested(contents.id) }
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
    const contents = tab(1)
    const left = vi.fn()
    pages.onCommitted(left)
    pages.created(contents)
    pages.requested(1)
    pages.committed(contents, url, status)
    expect(pages.waiting()).toEqual([])
    expect(left).toHaveBeenCalledWith(contents, false)
    pages.reloadFailed()
    expect(contents.reload).not.toHaveBeenCalled()
  })

  it('forget one that is gone', () => {
    const pages = new WaitingPages<ReturnType<typeof tab>>()
    pages.created(tab(1))
    pages.requested(1)
    pages.gone(1)
    expect(pages.waiting()).toEqual([])
  })
})
