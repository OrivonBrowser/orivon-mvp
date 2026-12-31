import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NAME_FORMS } from '../../../protocols/name-forms.js'

vi.mock('electron', () => ({ nativeTheme: { shouldUseDarkColors: false }, WebContentsView: vi.fn(), app: { getPath: () => '' } }))

const { buildTabState } = await import('../tab-state.js')
const { connectionSignal } = await import('../signals/connection.js')

beforeEach(() => { NAME_FORMS.set([{ namespace: '.example', sign: '@', places: ['between'], row: 'r', by: 'Places' }]) })
afterEach(() => { NAME_FORMS.set([]) })

const contents = {
  getURL: () => 'http://sub.alice--place.example/x', getTitle: () => '', isLoading: () => false, isDestroyed: () => false,
  navigationHistory: { canGoBack: () => false, canGoForward: () => false }
}

describe('the state of a tab that shows a name written with a sign', () => {
  it('shows the name, says how to tone it and that the connection is not secure', () => {
    const state = buildTabState('t', undefined, contents as never, { dashboardUrl: 'about:blank', partnerOf: () => null })
    expect(state).toMatchObject({ url: 'http://sub.alice--place.example/x', displayUrl: 'sub.alice@place/x', written: { before: 'sub.', name: 'alice@place' } })
    expect(connectionSignal.state?.({ view: {}, internalPage: null } as never, contents as never)).toEqual({ connection: 'insecure' })
  })
})
