// The press of Add to browser on a page a site's scheme was loaded outside every scope on: when the install it asks for fails, the failure is said through the sink the caller gives, which in a private session
// writes no address of the site, and an error that quotes the site's address is not written as it is.
import { afterEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({ handlers: [] as Array<(event: unknown, contents: unknown) => void> }))
vi.mock('electron', () => ({ app: { on: (_event: string, handler: (event: unknown, contents: unknown) => void) => { electron.handlers.push(handler) } } }))
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion: vi.fn() }))
vi.mock('../../sessions/permission-gate.js', () => ({ configureProtocolOffer: vi.fn() }))
vi.mock('../../shell/scoped-links.js', () => ({ configureScopedLinks: vi.fn() }))
vi.mock('../../shell/page-started-load.js', () => ({ loadForPage: vi.fn() }))
vi.mock('../../install/dialog-caller.js', () => ({ dialogCallerFor: vi.fn(() => undefined) }))
vi.mock('../../site-settings/site-popups.js', () => ({ sitePopups: { personInput: () => true, spendInput: () => () => {} } }))
vi.mock('../../verifier/protocol-scopes-store.js', () => ({ protocolScopes: {} }))
vi.mock('../../../protocols/address.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../../../protocols/address.js')>(), ADDRESSES: { claimedSchemes: () => [], servedUrl: () => undefined } }))

const { installProtocolScopes } = await import('../protocol-scope-wiring.js')
const { ADD_TO_BROWSER_FRAGMENT } = await import('../../../protocols/verifier-host/protocol.js')
const { onTheFlySinks } = await import('../on-the-fly-sinks.js')
const { loadForPage } = await import('../../shell/page-started-load.js')
const { configureScopedLinks } = await import('../../shell/scoped-links.js')

const SITE = 'https://site.example'
const SCOPE = { origin: SITE, declarationId: 'peers', name: 'Peers' }

afterEach(() => { electron.handlers.length = 0; vi.restoreAllMocks() })

/** The wiring installed over a scope that claims the scheme and an install that fails quoting the site's address, and the page's press of Add to browser run through it. */
async function pressed (privateSession: boolean): Promise<string> {
  const lines: string[] = []
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { lines.push(parts.map((part) => part instanceof Error ? `${part.message} ${part.stack ?? ''}` : String(part)).join(' ')) })
  const scopes = { navigated: () => {}, gone: () => {}, claimOf: () => SCOPE, scopeOfTab: () => undefined }
  const ctx = { integrationInstall: { addOne: async () => { throw new Error(`the page ${SITE}/index.html did not load`) } } }
  installProtocolScopes(ctx as never, () => undefined, { onceEmpty: () => {} } as never, onTheFlySinks(privateSession).failed, scopes as never)
  const events: Record<string, (...args: unknown[]) => void> = {}
  const contents = { id: 7, getType: () => 'window', on: (event: string, handler: (...args: unknown[]) => void) => { events[event] = handler }, isDestroyed: () => false }
  for (const handler of electron.handlers) handler({}, contents)
  events['did-navigate-in-page']?.({}, `https://thing.peers.orivon/#${ADD_TO_BROWSER_FRAGMENT}`, true)
  await vi.waitFor(() => { expect(lines.length).toBeGreaterThan(0) })
  return lines.join('\n')
}

describe('the failure of the install a press of Add to browser asked for', () => {
  it('names no address of the site in a private session', async () => {
    const said = await pressed(true)
    expect(said).toContain('adding a site')
    expect(said).not.toContain('site.example')
  })

  it('is written as it is in any other session', async () => {
    expect(await pressed(false)).toContain('site.example')
  })
})

describe('a link opened beside the page, in its scope', () => {
  it('takes the cookies a load that page started would', () => {
    const opened = { id: 9 }
    const scopes = { navigated: () => {}, gone: () => {}, claimOf: () => SCOPE, scopeOfTab: () => undefined, forAddress: () => ({ token: 't' }), join: () => true }
    installProtocolScopes({ openTabs: { open: () => opened } } as never, () => undefined, { onceEmpty: () => {} } as never, onTheFlySinks(false).failed, scopes as never)
    const openScoped = vi.mocked(configureScopedLinks).mock.lastCall![0]

    openScoped('peers://thing', { tab: { id: 7, getURL: () => `${SITE}/page` } as never, origin: SITE, admit: () => () => {} })

    expect(loadForPage).toHaveBeenCalledWith(opened, `${SITE}/page`, 'peers://thing')
  })
})
