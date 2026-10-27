import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ARM_MS, STATUS_POLL_MS, Web3sitesPart } from '../settings/web3sites/web3sites-part.js'
import { dataBusyWords, deleteFailureWords, deletedWords, exportFailureWords, exportedWords, importedWords, importFailureWords, noExportWords, noFolderWords, noImportWords, openFolderFailureWords, refusedWords } from '../settings/web3sites/web3sites-model.js'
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

describe('Web3sitesPart Export', () => {
  const status = { busy: null, filesFolder: 'exists', private: false }

  it('asks main to export and says what is in the file', async () => {
    const { apps, request } = part((command) => command.type === 'export' ? { ok: true, fileName: 'a.orivon-site.zip' } : status)
    await apps.exportData(ORIGIN)
    expect(request).toHaveBeenCalledWith('web3siteData', { type: 'export', origin: ORIGIN })
    expect(apps.exported.get(ORIGIN)).toBe('Exported to a.orivon-site.zip: its files, browser storage and permissions.')
    expect(apps.exporting.has(ORIGIN)).toBe(false)
  })

  it('says why browser storage was left out', async () => {
    const { apps } = part((command) => command.type === 'export' ? { ok: true, fileName: 'a.zip', leftOut: 'open' } : status)
    await apps.exportData(ORIGIN)
    expect(apps.exported.get(ORIGIN)).toBe('Exported to a.zip: its files and permissions. Browser storage was left out because the site is open; close its tabs and export again to include it.')
  })

  it('says nothing when the person cancels, and clears the line of the last export', async () => {
    let reply: unknown = { ok: true, fileName: 'a.zip' }
    const { apps } = part((command) => command.type === 'export' ? reply : status)
    await apps.exportData(ORIGIN)
    reply = { ok: false, reason: 'cancelled' }
    await apps.exportData(ORIGIN)
    expect(apps.exported.has(ORIGIN)).toBe(false)
    expect(apps.dataProblem.has(ORIGIN)).toBe(false)
  })

  it('words a site that is too large as a problem and any other failure as a retry', async () => {
    let reply: unknown = { ok: false, reason: 'too-large' }
    const { apps } = part((command) => command.type === 'export' ? reply : status)
    await apps.exportData(ORIGIN)
    expect(apps.dataProblem.get(ORIGIN)).toBe('Not exported: this site keeps more than 1 GB. Use Open folder to copy its files.')
    reply = { ok: false, reason: 'failed' }
    await apps.exportData(ORIGIN)
    expect(apps.dataProblem.get(ORIGIN)).toBe('Orivon could not export this site. Try again.')
  })

  it('treats a failed request as a failed export', async () => {
    const { apps } = part(() => { throw new Error('closed') })
    await apps.exportData(ORIGIN)
    expect(apps.dataProblem.get(ORIGIN)).toBe('Orivon could not export this site. Try again.')
  })

  it('does not start a second export of a site while one waits for its dialog', async () => {
    let release: (reply: unknown) => void = () => {}
    const { apps, request } = part((command) => command.type === 'export' ? new Promise((resolve) => { release = resolve }) : status)
    const first = apps.exportData(ORIGIN)
    await apps.exportData(ORIGIN)
    expect(request.mock.calls.filter(([, command]) => (command as { type: string }).type === 'export')).toHaveLength(1)
    release({ ok: true, fileName: 'a.zip' })
    await first
  })

  it('is cleared by the next action on the site', async () => {
    const { apps } = part((command) => command.type === 'export' ? { ok: true, fileName: 'a.zip' } : { ok: true, failed: [], ...status })
    await apps.exportData(ORIGIN)
    await apps.openFolder(ORIGIN)
    expect(apps.exported.has(ORIGIN)).toBe(false)
    await apps.exportData(ORIGIN)
    await apps.pressDelete(ORIGIN)
    expect(apps.exported.has(ORIGIN)).toBe(false)
  })

  it('is unavailable in a private window, with the reason as its title', () => {
    expect(noExportWords({ busy: null, filesFolder: 'exists', private: true })).toBe('Not available in a private window')
    expect(noExportWords({ busy: null, filesFolder: 'exists', private: false })).toBeUndefined()
    expect(noExportWords(undefined)).toBeUndefined()
  })

  it('words each place browser storage can be left out of', () => {
    const words = (leftOut: string): string => exportedWords({ ok: true, fileName: 'a.zip', leftOut })
    expect(words('background')).toContain('still running in the background; export again in a minute')
    expect(words('shared-storage')).toContain('this site shares the browser\'s storage')
    expect(words('too-large')).toContain('too large')
    expect(words('something-new')).toBe('Exported to a.zip: its files and permissions. Browser storage was left out.')
    expect(exportFailureWords('private')).toBe('Not available in a private window')
  })
})

describe('Web3sitesPart Import folder', () => {
  const status = { busy: null, filesFolder: 'exists', private: false }

  it('asks main to import and says what came in and what did not', async () => {
    const { apps, request } = part((command) => command.type === 'importFolder' ? { ok: true, imported: { files: 214, bytes: 13_000_000 }, source: 'lounge-home' } : status)
    await apps.importFolder(ORIGIN)
    expect(request).toHaveBeenCalledWith('web3siteData', { type: 'importFolder', origin: ORIGIN })
    expect(apps.imported.get(ORIGIN)).toBe('Imported 214 files (12 MB) from lounge-home. Browser storage from another app is not imported.')
    expect(apps.importing.has(ORIGIN)).toBe(false)
  })

  it('says nothing when the person cancels, and clears the line of the last import', async () => {
    let reply: unknown = { ok: true, imported: { files: 1, bytes: 5 }, source: 'f' }
    const { apps } = part((command) => command.type === 'importFolder' ? reply : status)
    await apps.importFolder(ORIGIN)
    expect(apps.imported.get(ORIGIN)).toBe('Imported 1 file (5 bytes) from f. Browser storage from another app is not imported.')
    reply = { ok: false, reason: 'cancelled' }
    await apps.importFolder(ORIGIN)
    expect(apps.imported.has(ORIGIN)).toBe(false)
    expect(apps.dataProblem.has(ORIGIN)).toBe(false)
  })

  it('words each refusal', () => {
    expect(importFailureWords({ ok: false, reason: 'link', detail: 'sub/l' })).toBe('This folder holds a link to somewhere else (sub/l), which Orivon does not import.')
    expect(importFailureWords({ ok: false, reason: 'too-many' })).toBe('This folder holds more than 50 000 files or more than 1 GB.')
    expect(importFailureWords({ ok: false, reason: 'too-large' })).toBe('This folder holds more than 50 000 files or more than 1 GB.')
    expect(importFailureWords({ ok: false, reason: 'quota', detail: 1_048_576, size: 5 * 1_048_576 })).toBe('This site keeps no more than 1.0 MB; the folder holds 5.0 MB.')
    expect(importFailureWords({ ok: false, reason: 'open' })).toBe('Close this site\'s tabs first.')
    expect(importFailureWords({ ok: false, reason: 'background' })).toBe('This site is still running in the background. Try again in a minute.')
    expect(importFailureWords({ ok: false, reason: 'failed' })).toBe('Orivon could not import this folder. Its files are as they were. Try again.')
    expect(importFailureWords({ ok: false, reason: 'cancelled' })).toBeUndefined()
  })

  it('treats a failed request as a failed import', async () => {
    const { apps } = part(() => { throw new Error('closed') })
    await apps.importFolder(ORIGIN)
    expect(apps.dataProblem.get(ORIGIN)).toBe('Orivon could not import this folder. Its files are as they were. Try again.')
  })

  it('does not start a second import of a site while one waits for its dialog', async () => {
    let release: (reply: unknown) => void = () => {}
    const { apps, request } = part((command) => command.type === 'importFolder' ? new Promise((resolve) => { release = resolve }) : status)
    const first = apps.importFolder(ORIGIN)
    await apps.importFolder(ORIGIN)
    expect(request.mock.calls.filter(([, command]) => (command as { type: string }).type === 'importFolder')).toHaveLength(1)
    release({ ok: false, reason: 'cancelled' })
    await first
  })

  it('is unavailable in a private window or for a site that keeps no files, each with its reason', () => {
    const fs = { ...SITE, capabilityRows: [{ capability: 'fs', on: false }] } as unknown as SiteRow
    expect(noImportWords(SITE, { busy: null, filesFolder: 'exists', private: true })).toBe('Not available in a private window')
    expect(noImportWords(SITE, { busy: null, filesFolder: 'none', private: false })).toBe('This site does not keep files')
    expect(noImportWords(fs, { busy: null, filesFolder: 'none', private: false })).toBeUndefined()
    expect(noImportWords(SITE, { busy: null, filesFolder: 'exists', private: false })).toBeUndefined()
    expect(noImportWords(SITE, undefined)).toBeUndefined()
  })

  it('words a folder of one file in the singular', () => {
    expect(importedWords({ ok: true, imported: { files: 1, bytes: 2048 }, source: 'x' })).toContain('Imported 1 file (2.0 KB) from x.')
  })
})
