// evaluateInShowing against fake pages: no Electron is launched.
import { describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { evaluateInShowing } from './e2e-helpers.js'

const ADDRESS = 'https://site.example/'
const chrome = { url: () => 'file:///app/out/renderer/index.html' } as unknown as Page

interface FakeView { url: () => string, isClosed: () => boolean, evaluate: () => Promise<unknown> }
const view = (answer: () => Promise<unknown>, url = ADDRESS): FakeView => ({ url: () => url, isClosed: () => false, evaluate: answer })
const appOf = (views: () => FakeView[]): ElectronApplication => ({ windows: () => [chrome, ...views()] }) as unknown as ElectronApplication
const read = async (app: ElectronApplication, timeoutMs?: number): Promise<unknown> => await evaluateInShowing(app, chrome, ADDRESS, () => 'unused', timeoutMs)

describe('evaluateInShowing', () => {
  it('answers with what the page showing the address says', async () => {
    expect(await read(appOf(() => [view(async () => 'swarm')]))).toBe('swarm')
  })

  it('tries again against the page that shows the address now when the first one is torn down under the read', async () => {
    let reads = 0
    const old = view(async () => { reads++; throw new Error('page.evaluate: Execution context was destroyed, most likely because of a navigation') })
    const fresh = view(async () => 'from the new page')
    let swapped = false
    setTimeout(() => { swapped = true }, 120)
    expect(await read(appOf(() => [swapped ? fresh : old]), 2_000)).toBe('from the new page')
    expect(reads).toBeGreaterThan(0)
  })

  it('tries again while no page shows the address yet', async () => {
    let listed = false
    setTimeout(() => { listed = true }, 120)
    expect(await read(appOf(() => listed ? [view(async () => 'late')] : []), 2_000)).toBe('late')
  })

  it('fails at once on an error that is not the page going away', async () => {
    let reads = 0
    const broken = view(async () => { reads++; throw new TypeError('fetch failed') })
    await expect(read(appOf(() => [broken]), 2_000)).rejects.toThrow('fetch failed')
    expect(reads).toBe(1)
  })

  it('names the address and gives up when the page is never there, or never answers', async () => {
    await expect(read(appOf(() => []), 300)).rejects.toThrow(`no page showing ${ADDRESS} answered within 300ms`)
    await expect(read(appOf(() => [view(async () => await new Promise(() => {}))]), 300)).rejects.toThrow(`the page showing ${ADDRESS} did not answer within 300ms`)
  })
})
