import { describe, expect, it, vi } from 'vitest'

vi.mock('../tab-factory.js', () => ({ BLANK_URL: 'about:blank' }))
vi.mock('../load-in-tab.js', () => ({ repartitionForTarget: vi.fn(() => false) }))
vi.mock('../tab-view.js', () => ({ EXIT_FULLSCREEN_WORLD_ID: 1001 }))

const { openWebContent } = await import('../../startup/web-ready.js')
const { navigateTab } = await import('../tab-navigation.js')

// Web pages may load: tab-navigation-web-ready.test.ts is the one that holds the gate shut.
openWebContent()

type Env = Parameters<typeof navigateTab>[0]
type Settle = (error?: Error) => void

/** One tab whose load is held until the test settles it, so the record can be read while the load is under way. */
function setup (): { record: { typedSearch?: string, view: unknown, partition: undefined }, navigate: (input: string) => void, settle: Settle } {
  let settle: Settle = () => {}
  const loadURL = vi.fn(async () => await new Promise<void>((resolve, reject) => { settle = (error) => { if (error === undefined) resolve(); else reject(error) } }))
  const record = { view: { webContents: { isDestroyed: () => false, loadURL, getURL: () => '' } }, partition: undefined } as { typedSearch?: string, view: unknown, partition: undefined }
  const env = {
    record: () => record,
    liveWebContents: () => undefined,
    openInternal: vi.fn(),
    viewSource: vi.fn(() => true),
    searchUrl: (query: string) => `https://engine.example/#/search?q=${encodeURIComponent(query)}`
  } as unknown as Env
  return { record, navigate: (input) => { navigateTab(env, 'tab-1', input) }, settle: (error) => { settle(error) } }
}

describe('a search typed into the address bar', () => {
  it('is the address the tab shows while it loads', () => {
    const { record, navigate } = setup()
    navigate('free speech')
    expect(record.typedSearch).toBe('https://engine.example/#/search?q=free%20speech')
  })

  it('is no address when the text is an address the person typed', () => {
    const { record, navigate } = setup()
    navigate('https://typed.example/page')
    expect(record.typedSearch).toBeUndefined()
  })

  it('replaces an earlier search with an address typed after it', () => {
    const { record, navigate } = setup()
    navigate('free speech')
    navigate('https://typed.example/page')
    expect(record.typedSearch).toBeUndefined()
  })

  it('is no address once the page refused to be left, since the load never began', async () => {
    const { record, navigate, settle } = setup()
    navigate('free speech')
    settle(new Error('ERR_ABORTED'))
    await vi.waitFor(() => { expect(record.typedSearch).toBeUndefined() })
  })

  it('stays while the load is under way, whatever the load later does', async () => {
    const { record, navigate, settle } = setup()
    navigate('free speech')
    await Promise.resolve()
    expect(record.typedSearch).toBeDefined()
    settle()
  })
})
