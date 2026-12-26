import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GateDeps } from '../gate.js'
import type { TabRecord } from '../../tab-types.js'

// A window of its own that a routed app's page opens: the page in it stays in the app's session, and an address outside
// that session is asked about before a window loads it.

let deps: GateDeps
vi.mock('electron', () => ({ WebContentsView: class {} }))
vi.mock('../gate.js', () => ({ createAppWindowGate: (given: GateDeps) => { deps = given; return () => undefined } }))
vi.mock('../../question/ask-question.js', () => ({ askQuestion: vi.fn() }))
const openPageWindow = vi.fn()
vi.mock('../open-page-window.js', () => ({ openPageWindow }))
const leaveForOpen = vi.fn()
const chooseLeave = vi.fn()
vi.mock('../../leaving-route.js', () => ({ leaveForOpen, chooseLeave }))

const { appWindowFor } = await import('../for-tab.js')
const { setLeavingRoutes } = await import('../../../route/leaving-routes.js')

const APP = 'https://routed.example'
const PARTITION = 'persist:app-1'
const HELD = { origin: APP, partition: PARTITION }
const view = {} as never
const adoptPopup = vi.fn()
const openBlobTab = vi.fn()

beforeEach(() => {
  for (const mock of [openPageWindow, leaveForOpen, chooseLeave, adoptPopup, openBlobTab]) mock.mockReset()
  setLeavingRoutes({ world: { isRouted: (origin: string) => origin === APP, isInstalledApp: () => true, routedOriginOf: () => undefined, servedOrigin: () => undefined } } as never)
  const record = { partition: PARTITION, host: { services: {}, window: {}, adoptPopup, openBlobTab } } as unknown as TabRecord
  appWindowFor({ getURL: () => `${APP}/` } as never, record, () => {})
})
afterEach(() => { setLeavingRoutes(undefined) })

describe('a window a routed app opens', () => {
  it('is held in the session of the app, as a window or as a tab', () => {
    deps.openWindow({ view, partition: PARTITION, url: 'https://news.example/' }, 'width=300')
    expect(openPageWindow).toHaveBeenCalledWith({}, {}, expect.anything(), 'width=300', undefined, HELD)
    deps.asTab(view, PARTITION, 'https://news.example/')
    expect(adoptPopup).toHaveBeenCalledWith(view, PARTITION, true, undefined, HELD)
  })

  it.each([['cancel', 0], ['direct', 1]] as const)('loads an address outside the session as the person answers: %s', async (kind, windows) => {
    leaveForOpen.mockReturnValue({ kind: 'served', origin: 'https://site.example', app: APP })
    chooseLeave.mockResolvedValue({ kind })
    deps.openWindow({ url: 'https://site.example/', loadOptions: undefined }, 'width=300')
    expect(openPageWindow).not.toHaveBeenCalled()
    await new Promise((resolve) => setImmediate(resolve))
    expect(openPageWindow).toHaveBeenCalledTimes(windows)
  })

  it('opens an address that needs no question at once', () => {
    leaveForOpen.mockReturnValue(undefined)
    deps.openWindow({ url: `${APP}/two`, loadOptions: undefined }, 'width=300')
    expect(openPageWindow).toHaveBeenCalledOnce()
  })
})
