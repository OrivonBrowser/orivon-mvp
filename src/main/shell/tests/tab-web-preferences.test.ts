import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ WebContentsView: vi.fn() }))
const { tabWebPreferences } = await import('../tab-view.js')
const { providePageDoors } = await import('../page-doors-list.js')

describe('every tab\'s webPreferences', () => {
  const prefs = tabWebPreferences('/preload/app.js', undefined)

  it('keeps the page sandboxed and apart from Node', () => {
    expect(prefs).toMatchObject({ contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true })
  })

  it('runs the preload in the top frame only, and leaves a page\'s dialogs to Electron\'s dialog event', () => {
    expect(prefs.nodeIntegrationInSubFrames).toBeUndefined()
    expect(prefs.disableDialogs).toBeUndefined()
  })

  it('starts a page\'s process with the arguments it is given and no other: the names pages find coins under are asked for by each document', () => {
    providePageDoors(() => [{ name: 'fixture', title: 'Fixture', icon: '', methods: [], failure: 'throws', declined: { code: 1 }, absent: { code: 2 } }])
    try {
      expect(tabWebPreferences('/preload/app.js', undefined).additionalArguments).toBeUndefined()
      expect(tabWebPreferences('/preload/app.js', undefined, ['--orivon-app-tab']).additionalArguments).toEqual(['--orivon-app-tab'])
    } finally {
      providePageDoors(undefined)
    }
  })

  it('is the same for a popup\'s own and an app\'s tab', () => {
    const app = tabWebPreferences('/preload/app.js', 'persist:x', ['--orivon-app-tab'])
    expect(app).toMatchObject({ sandbox: true, nodeIntegration: false })
    expect(app.nodeIntegrationInSubFrames).toBeUndefined()
    expect(app.disableDialogs).toBeUndefined()
  })

  it('turns on the media track lists for an app tab only', () => {
    const app = tabWebPreferences('/preload/app.js', 'persist:x', ['--orivon-app-tab'])
    expect(app.enableBlinkFeatures).toBe('AudioVideoTracks')
    expect(prefs.enableBlinkFeatures).toBeUndefined()
    expect(tabWebPreferences('/preload/app.js', 'persist:x', ['--other']).enableBlinkFeatures).toBeUndefined()
  })
})
