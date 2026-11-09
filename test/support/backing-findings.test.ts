// backingFindings against fake pages: no Electron is launched.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { backingFindings } from './qa-visual.js'

const ADDRESS = 'orivon://newtab/'
const BACKED = '#101820'

interface Recorded { url: string, color: string | undefined, loading: boolean }
const appOf = (views: Recorded[]): ElectronApplication => ({ evaluate: async () => views }) as unknown as ElectronApplication
const pageOf = (read: () => Promise<unknown>, url = ADDRESS): Page => ({ url: () => url, evaluate: read }) as unknown as Page
const paints = (rgb: string) => async (): Promise<string[]> => [rgb, '', 'rgba(0, 0, 0, 0)', '']

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('backingFindings', () => {
  it('reports a shown view whose page paints another colour than the one main backs it with', async () => {
    const result = await backingFindings(appOf([{ url: ADDRESS, color: BACKED, loading: false }]), [pageOf(paints('rgb(255, 255, 255)'))])
    expect(result.found).toEqual([{ url: ADDRESS, recorded: BACKED, page: '#ffffff' }])
    expect(result.skipped).toEqual([])
  })

  it('is quiet for a view whose page paints the colour it is backed with', async () => {
    const result = await backingFindings(appOf([{ url: ADDRESS, color: BACKED, loading: false }]), [pageOf(paints('rgb(16, 24, 32)'))])
    expect(result).toEqual({ found: [], skipped: [] })
  })

  it('gives up on the page of a tab that is still loading after a few seconds, and says it did not compare that view', async () => {
    const result = backingFindings(appOf([{ url: ADDRESS, color: BACKED, loading: true }]), [pageOf(async () => await new Promise(() => {}))])
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await result).toEqual({ found: [], skipped: [{ url: ADDRESS, why: expect.stringContaining('loading') }] })
  })

  it('says why it did not compare the view of a tab still loading whose page fails the read at once, in the failure\'s words, and does not wait', async () => {
    const result = backingFindings(appOf([{ url: ADDRESS, color: BACKED, loading: true }]), [pageOf(async () => { throw new Error('Execution context was destroyed, most likely because of a navigation\n  at call log') })])
    const { found, skipped } = await result
    expect(found).toEqual([])
    expect(skipped).toEqual([{ url: ADDRESS, why: expect.stringContaining('Execution context was destroyed, most likely because of a navigation') }])
    expect(skipped[0]?.why).not.toContain('did not answer')
    expect(skipped[0]?.why).not.toContain('call log')
  })

  it('waits as long as a page that is not loading takes, and passes its failure on', async () => {
    let settled = false
    const result = backingFindings(appOf([{ url: ADDRESS, color: BACKED, loading: false }]), [pageOf(async () => await new Promise(() => {}))])
    void result.then(() => { settled = true }, () => { settled = true })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(settled).toBe(false)
    await expect(backingFindings(appOf([{ url: ADDRESS, color: BACKED, loading: false }]), [pageOf(async () => { throw new Error('page is gone') })])).rejects.toThrow('page is gone')
  })
})
