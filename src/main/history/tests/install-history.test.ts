import { describe, expect, it, vi } from 'vitest'
import type { App, WebContents } from 'electron'
import type { InternalPageRegistry } from '../../pages/internal-registry.js'
import type { WindowRegistry } from '../../shell/window-registry.js'
import type { HistoryHost } from '../attach-history.js'
import type { HistoryService } from '../history-service.js'
import { installHistory } from '../install-history.js'

const captured: HistoryHost[] = []
vi.mock('../attach-history.js', () => ({ attachHistory: (_contents: unknown, _history: unknown, host: HistoryHost) => { captured.push(host) } }))

const temporary = { name: 'temporary' }
vi.mock('../../route/leaving-routes.js', () => ({ isTemporaryRouteSession: (session: unknown) => session === temporary }))

function recordable (contents: WebContents): boolean {
  captured.length = 0
  const windows = { findTab: () => ({ tabId: 't', window: { tabs: { getState: () => ({ tabs: [{ id: 't', isNewTab: false }] }) } } }) } as unknown as WindowRegistry
  const app = { on: (_event: string, listener: (event: unknown, contents: WebContents) => void) => { listener({}, contents) } } as unknown as Pick<App, 'on'>
  installHistory(app, windows, { pageOf: () => undefined } as unknown as InternalPageRegistry, {} as HistoryService)
  return captured[0]!.recordable(contents)
}

describe('what goes into history', () => {
  const tab = (session: object): WebContents => ({ getType: () => 'window', session }) as unknown as WebContents

  it('records a page in a tab', () => {
    expect(recordable(tab({}))).toBe(true)
  })

  it('records nothing from a temporary routed tab, which keeps nothing once closed', () => {
    expect(recordable(tab(temporary))).toBe(false)
  })
})
