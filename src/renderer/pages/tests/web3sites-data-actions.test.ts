import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ARM_MS, STATUS_POLL_MS, Web3sitesPart } from '../settings/web3sites/web3sites-part.js'
import { dataBusyWords, deleteFailureWords, deletedWords, noFolderWords, openFolderFailureWords, refusedWords } from '../settings/web3sites/web3sites-model.js'
import type { SiteDataStatus, SiteRow } from '../settings/web3sites/web3sites-model.js'
import type { OrivonInternal } from '../shared/bridge.js'

const ORIGIN = 'https://site.example'
const SITE = { origin: ORIGIN, appName: 'Site', display: ORIGIN, icon: null, keptOffline: null, capabilityRows: [], pickedPathRows: [], deviceRows: [], linkSchemes: [], storage: { filesBytes: 0, codeBytes: 0 }, route: { state: 'off', via: null, blocked: {} } } as SiteRow

function part (data: (command: { type: string }) => unknown): { apps: Web3sitesPart, request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(async (domain: string, command: { type: string }) => domain === 'apps' ? { apps: [SITE], identity: 'keychain' } : data(command))
  return { apps: new Web3sitesPart({ request } as unknown as OrivonInternal, () => {}), request }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('Web3sitesPart Delete', () => {
  it('sends nothing on the first press and deletes on the second', async () => {
    const { apps, request } = part(() => ({ ok: true, failed: [] }))
    await apps.fetch()
    await apps.pressDelete(ORIGIN)
    expect(apps.armedDelete).toBe(ORIGIN)
    expect(request.mock.calls.filter(([domain]) => domain === 'web3siteData')).toEqual([])
    await apps.pressDelete(ORIGIN)
    expect(apps.armedDelete).toBeNull()
    expect(request).toHaveBeenCalledWith('web3siteData', { type: 'delete', origin: ORIGIN })
    expect(apps.deleted.get('permissions')).toBe('Deleted site.example: its files, browser storage, permissions and offline copy.')
    expect(request).toHaveBeenLastCalledWith('apps', { type: 'list' })
  })

  it('disarms after ARM_MS, so a press after that arms again', async () => {
    const { apps, request } = part(() => ({ ok: true, failed: [] }))
    await apps.pressDelete(ORIGIN)
    vi.advanceTimersByTime(ARM_MS - 1)
    expect(apps.armedDelete).toBe(ORIGIN)
    vi.advanceTimersByTime(1)
    expect(apps.armedDelete).toBeNull()
    await apps.pressDelete(ORIGIN)
    expect(apps.armedDelete).toBe(ORIGIN)
    expect(request.mock.calls.filter(([domain]) => domain === 'web3siteData')).toEqual([])
  })

  it('arms for one site at a time: a press on another site starts over', async () => {
    const { apps } = part(() => ({ ok: true, failed: [] }))
    await apps.pressDelete(ORIGIN)
    await apps.pressDelete('https://other.example')
    expect(apps.armedDelete).toBe('https://other.example')
  })

  it('names what could not be deleted and keeps the row', async () => {
    const { apps } = part(() => ({ ok: false, failed: ['browser storage', 'list'] }))
    await apps.fetch()
    await apps.pressDelete(ORIGIN)
    await apps.pressDelete(ORIGIN)
    expect(apps.dataProblem.get(ORIGIN)).toBe('Orivon could not delete everything: browser storage, list. Try again.')
    expect(apps.deleted.size).toBe(0)
  })

  it('reads the status again after a refusal: a site in use shows its note and no second line', async () => {
    const { apps } = part((command) => command.type === 'status' ? { busy: 'open', filesFolder: 'exists', private: false } : { ok: false, failed: [], refused: 'a tab of this site is open' })
    await apps.pressDelete(ORIGIN)
    await apps.pressDelete(ORIGIN)
    expect(apps.dataStatus.get(ORIGIN)?.busy).toBe('open')
    expect(apps.dataProblem.has(ORIGIN)).toBe(false)
    expect(apps.deleted.size).toBe(0)
  })

  it('words any other refusal with the reason main gave, and says nothing was deleted', async () => {
    const { apps } = part((command) => command.type === 'status' ? { busy: null, filesFolder: 'exists', private: false } : { ok: false, failed: [], refused: 'other code relies on its kept copy' })
    await apps.pressDelete(ORIGIN)
    await apps.pressDelete(ORIGIN)
    expect(apps.dataProblem.get(ORIGIN)).toBe('Orivon did not delete anything: other code relies on its kept copy.')
    expect(apps.deleted.size).toBe(0)
  })

  it('treats a failed request as a failed delete', async () => {
    const { apps } = part(() => { throw new Error('closed') })
    await apps.pressDelete(ORIGIN)
    await apps.pressDelete(ORIGIN)
    expect(apps.dataProblem.get(ORIGIN)).toBe('Orivon could not delete everything: Orivon did not answer. Try again.')
  })
})

describe('Web3sitesPart status and Open folder', () => {
  it('asks for the status when a panel opens, not when it closes', async () => {
    const { apps, request } = part(() => ({ busy: 'open', filesFolder: 'exists', private: false }))
    apps.toggle(ORIGIN)
    await vi.waitFor(() => { expect(apps.dataStatus.get(ORIGIN)).toEqual({ busy: 'open', filesFolder: 'exists', private: false }) })
    request.mockClear()
    apps.toggle(ORIGIN)
    expect(request).not.toHaveBeenCalled()
  })

  it('shows the reason main gave when the folder did not open, and clears it at the next press', async () => {
    const { apps } = part(() => ({ ok: false, reason: 'This site keeps no files' }))
    await apps.openFolder(ORIGIN)
    expect(apps.dataProblem.get(ORIGIN)).toBe('Orivon could not open the folder: This site keeps no files.')
    await apps.pressDelete(ORIGIN)
    expect(apps.dataProblem.has(ORIGIN)).toBe(false)
  })
})

describe('Web3sitesPart keeps an open panel\'s status current', () => {
  it('reads the status of every open panel again whenever the list is fetched', async () => {
    let busy: SiteDataStatus['busy'] = 'open'
    const { apps } = part(() => ({ busy, filesFolder: 'exists', private: false }))
    await apps.fetch()
    apps.toggle(ORIGIN)
    await vi.waitFor(() => { expect(apps.dataStatus.get(ORIGIN)?.busy).toBe('open') })
    busy = null
    await apps.fetch()
    await vi.waitFor(() => { expect(apps.dataStatus.get(ORIGIN)?.busy).toBeNull() })
  })

  it('asks again after a pause while a panel\'s site is in use, and stops once it is not', async () => {
    let busy: SiteDataStatus['busy'] = 'open'
    const { apps, request } = part(() => ({ busy, filesFolder: 'exists', private: false }))
    apps.toggle(ORIGIN)
    await vi.waitFor(() => { expect(apps.dataStatus.get(ORIGIN)?.busy).toBe('open') })
    busy = null
    await vi.advanceTimersByTimeAsync(STATUS_POLL_MS)
    await vi.waitFor(() => { expect(apps.dataStatus.get(ORIGIN)?.busy).toBeNull() })
    request.mockClear()
    await vi.advanceTimersByTimeAsync(STATUS_POLL_MS * 3)
    expect(request).not.toHaveBeenCalled()
  })

  it('reads them again when the page becomes visible, and not when it is hidden', async () => {
    const listeners: Array<() => void> = []
    const doc = { visibilityState: 'hidden', addEventListener: (_type: string, listener: () => void) => { listeners.push(listener) } }
    vi.stubGlobal('document', doc)
    try {
      const { apps, request } = part(() => ({ busy: null, filesFolder: 'exists', private: false }))
      apps.open.add(ORIGIN)
      listeners[0]?.()
      expect(request).not.toHaveBeenCalled()
      doc.visibilityState = 'visible'
      listeners[0]?.()
      await vi.waitFor(() => { expect(request).toHaveBeenCalledWith('web3siteData', { type: 'status', origin: ORIGIN }) })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('the words of the data actions', () => {
  const status = (over: Partial<SiteDataStatus>): SiteDataStatus => ({ busy: null, filesFolder: 'exists', private: false, ...over })

  it('asks for tabs to be closed only for a page, and says a copy is under way for a copy', () => {
    expect(dataBusyWords('open')).toBe('Close this site\'s tabs to import or delete its data.')
    expect(dataBusyWords('copying')).toContain('copying')
    expect(dataBusyWords('background')).toBeUndefined()
    expect(dataBusyWords(null)).toBeUndefined()
  })

  it('disables the folder only for a site with no folder that holds no fs permission, and in a private window', () => {
    const fs = { ...SITE, capabilityRows: [{ capability: 'fs', on: true, canTurnOn: true, warning: false, message: '', patterns: [] }] } as SiteRow
    expect(noFolderWords(SITE, undefined)).toBeUndefined()
    expect(noFolderWords(SITE, status({ filesFolder: 'none' }))).toBe('This site keeps no files')
    expect(noFolderWords(SITE, status({}))).toBeUndefined()
    expect(noFolderWords(fs, status({ filesFolder: 'none' }))).toBeUndefined()
    expect(noFolderWords(fs, status({ private: true }))).toContain('private window')
  })

  it('words a deleted site by its domain, and failures with the part that failed', () => {
    expect(deletedWords(SITE)).toBe('Deleted site.example: its files, browser storage, permissions and offline copy.')
    expect(deletedWords({ display: 'https://x.eth' })).toContain('x.eth')
    expect(deleteFailureWords(['permissions'])).toBe('Orivon could not delete everything: permissions. Try again.')
    expect(refusedWords('a tab is open')).toBe('Orivon did not delete anything: a tab is open.')
    expect(openFolderFailureWords('no such file')).toBe('Orivon could not open the folder: no such file.')
  })
})
