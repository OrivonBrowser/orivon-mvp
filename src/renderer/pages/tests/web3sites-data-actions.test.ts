import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ARM_CHOICES_MS, ARM_MS, STATUS_POLL_MS, Web3sitesPart } from '../settings/web3sites/web3sites-part.js'
import { ID_ROW_WORDS, armedDeleteWords, asksAboutId, dataBusyWords, hasDeleteQuestion, idWords, FEED_KEYS_ID, deleteFailureWords, deletedWithFailuresWords, deleteItems, deletedWords, firstTicked, KEPT_RECORDS_ID, libraryWords, noFolderWords, openFolderFailureWords, refusedWords, removalOf } from '../settings/web3sites/web3sites-model.js'
import { exportFailureWords, exportedWords, importedWords, importFailureWords, noExportWords, noImportWords } from '../settings/web3sites/data-transfer-words.js'
import { keptRecordsWords } from '../settings/web3sites/kept-records-words.js'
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
    expect(deleteFailureWords([])).toBe('Orivon could not delete everything: Orivon did not answer. Try again.')
    expect(refusedWords('a tab is open')).toBe('Orivon did not delete anything: a tab is open.')
    expect(openFolderFailureWords('no such file')).toBe('Orivon could not open the folder: no such file.')
  })
})

describe('the question of an armed Delete', () => {
  const item = (id: string, name: string, typeWords: string): { id: string, name: string, typeWords: string } => ({ id, name, typeWords })
  const status = (providedIntegrations: NonNullable<SiteDataStatus['providedIntegrations']>, providedExtensions: NonNullable<SiteDataStatus['providedExtensions']> = []): SiteDataStatus => ({ busy: null, filesFolder: 'none', private: false, providedIntegrations, providedExtensions })
  const site = { display: 'https://scoresite.eth' }

  it('lists each integration and then each extension the site added, and says they stay unless ticked', () => {
    const both = status([item(`${ORIGIN}#score`, 'Site score', 'Web3 Score')], [item('abcdefghijklmnopabcdefghijklmnop', 'Carried blocker', 'extension')])
    expect(deleteItems(both).map((each) => [each.kind, each.name])).toEqual([['integration', 'Site score'], ['extension', 'Carried blocker']])
    expect(armedDeleteWords(site, both)).toBe('Press again to delete. The integrations and extensions scoresite.eth added to your browser stay there unless you tick them:')
  })

  it('lists the keys of the Swarm feeds a site publishes under, last, and says that without a key nobody can update the address again', () => {
    const feeds = (count: number): SiteDataStatus => ({ ...status([item(`${ORIGIN}#score`, 'Site score', 'Web3 Score')]), swarmFeeds: count })
    expect(deleteItems(feeds(1)).map((each) => [each.kind, each.name, each.typeWords])).toEqual([['integration', 'Site score', 'Web3 Score'], ['feeds', 'The key of its Swarm feed', 'its address stops being updated']])
    expect(deleteItems(feeds(3)).at(-1)).toMatchObject({ kind: 'feeds', name: 'The keys of its 3 Swarm feeds', typeWords: 'their addresses stop being updated' })
    expect(deleteItems(feeds(0)).map((each) => each.kind)).toEqual(['integration'])
    expect(armedDeleteWords(site, feeds(2))).toBe('Press again to delete. The integrations and extensions scoresite.eth added to your browser, and the keys of its Swarm feeds, stay unless you tick them. Without a key nobody can update that address again:')
    expect(armedDeleteWords(site, { ...status([]), swarmFeeds: 1 })).toBe('Press again to delete. The keys of the Swarm feeds scoresite.eth publishes under stay on this computer unless you tick them. Without a key nobody can update that address again:')
  })

  it('says that the keys of an integration go only when it is ticked, when integrations installed from the site have feeds of their own', () => {
    const feeds = (count: number, integrations: number): SiteDataStatus => ({ ...status([item(`${ORIGIN}#score`, 'Site score', 'Web3 Score')]), swarmFeeds: count, integrationFeeds: integrations })
    const lastRow = (count: number, integrations: number): { name: string, typeWords: string } => deleteItems(feeds(count, integrations)).at(-1) as { name: string, typeWords: string }
    expect(lastRow(3, 2)).toMatchObject({ name: 'The key of its Swarm feed, and those of the integrations ticked above', typeWords: 'their addresses stop being updated' })
    expect(lastRow(4, 1)).toMatchObject({ name: 'The keys of its 3 Swarm feeds, and those of the integrations ticked above' })
    expect(lastRow(1, 1)).toMatchObject({ name: 'The keys of the Swarm feeds of the integrations ticked above', typeWords: 'their addresses stop being updated' })
    expect(lastRow(2, 2)).toMatchObject({ name: 'The keys of the Swarm feeds of the integrations ticked above' })
    expect(lastRow(1, 0)).toMatchObject({ name: 'The key of its Swarm feed', typeWords: 'its address stops being updated' })
    expect(deleteItems({ ...feeds(1, 0), swarmFeeds: 0 }).map((each) => each.kind)).toEqual(['integration'])
  })

  it('names the libraries of a site that added no integration or extension, since they go with it, and says nothing without any', () => {
    const libraries = [{ id: `${ORIGIN}#adder`, name: 'Shared adder' }, { id: `${ORIGIN}#second`, name: 'Second adder' }]
    expect(armedDeleteWords(site, { ...status([]), libraries })).toBe('Press again to delete. The libraries scoresite.eth added to your browser go with it: Shared adder, Second adder.')
    expect(armedDeleteWords(site, { ...status([]), libraries: [] })).toBeUndefined()
  })

  it('says under the list whether the libraries of the site go, which they do once every integration listed is ticked', () => {
    const libraries = [{ id: `${ORIGIN}#adder`, name: 'Shared adder' }]
    const listed = { ...status([item(`${ORIGIN}#score`, 'Site score', 'Web3 Score'), item(`${ORIGIN}#feed`, 'Site feed', 'catalogue')]), libraries }
    expect(libraryWords(site, listed, new Set([`${ORIGIN}#score`]))).toBe('Its libraries stay while an integration of scoresite.eth stays: Shared adder.')
    expect(libraryWords(site, listed, undefined)).toBe('Its libraries stay while an integration of scoresite.eth stays: Shared adder.')
    expect(libraryWords(site, listed, new Set([`${ORIGIN}#score`, `${ORIGIN}#feed`]))).toBe('Its libraries go too, since no integration of scoresite.eth stays: Shared adder.')
    expect(libraryWords(site, { ...listed, libraries: [] }, new Set([`${ORIGIN}#score`, `${ORIGIN}#feed`]))).toBeUndefined()
    expect(libraryWords(site, { ...status([]), libraries }, undefined)).toBeUndefined()
  })

  it('says nothing for a site that added nothing, or when the status is not known yet', () => {
    expect(armedDeleteWords(site, status([]))).toBeUndefined()
    expect(armedDeleteWords(site, { busy: null, filesFolder: 'none', private: false })).toBeUndefined()
    expect(armedDeleteWords(site, undefined)).toBeUndefined()
  })

  it('offers no Try again for what main says a second delete does not retry, and tells it in main\'s words', () => {
    const later = 'Orivon could not remove the files, and tries again the next time it starts.'
    expect(deleteFailureWords([], [later])).toBe(`Orivon deleted the site. ${later}`)
    expect(deleteFailureWords([], [later])).not.toContain('Try again')
    expect(deleteFailureWords(['permissions'], [later])).toBe(`Orivon could not delete everything: permissions. Try again. ${later}`)
    expect(deleteFailureWords([])).toBe('Orivon could not delete everything: Orivon did not answer. Try again.')
  })

  it('words a site that left the list although a part stayed: what failed, and what main says of the rest', () => {
    const later = 'It tries again the next time it starts.'
    expect(deletedWithFailuresWords(SITE, [], [later])).toBe(`Deleted site.example, but not everything. ${later}`)
    expect(deletedWithFailuresWords(SITE, ['integrations'], [later])).toBe(`Deleted site.example, but not everything. Orivon could not remove: integrations. ${later}`)
  })

  it('words what was removed with the site', () => {
    expect(deletedWords(site, ['Site score', 'Carried blocker'])).toBe('Deleted scoresite.eth: its files, browser storage, permissions and offline copy. Removed from your browser too: Site score, Carried blocker.')
  })
})

describe('what a Delete removed from the browser besides what was ticked', () => {
  const item = (id: string, name: string, typeWords: string): { id: string, name: string, typeWords: string } => ({ id, name, typeWords })
  const two = { busy: null, filesFolder: 'none', private: false, providedIntegrations: [item(`${ORIGIN}#score`, 'Site score', 'Web3 Score'), item(`${ORIGIN}#feed`, 'Site feed', 'catalogue')], providedExtensions: [], libraries: [{ id: `${ORIGIN}#adder`, name: 'Shared adder' }] } as SiteDataStatus

  it('names a library with the last integration of the site that goes: when every integration listed was ticked', () => {
    expect(removalOf(two, new Set([`${ORIGIN}#score`, `${ORIGIN}#feed`])).names).toEqual(['Site score', 'Site feed', 'Shared adder'])
    expect(deletedWords({ display: ORIGIN }, removalOf(two, new Set([`${ORIGIN}#score`, `${ORIGIN}#feed`])).names)).toBe('Deleted site.example: its files, browser storage, permissions and offline copy. Removed from your browser too: Site score, Site feed, Shared adder.')
  })

  it('names no library while an integration of the site stays, or when nothing was ticked', () => {
    expect(removalOf(two, new Set([`${ORIGIN}#score`])).names).toEqual(['Site score'])
    expect(removalOf(two, new Set()).names).toEqual([])
    expect(removalOf(two, undefined).names).toEqual([])
  })

  it('sends the ids of the libraries it showed when they go, and none while an integration stays', () => {
    expect(removalOf(two, new Set([`${ORIGIN}#score`, `${ORIGIN}#feed`])).libraries).toEqual([`${ORIGIN}#adder`])
    expect(removalOf(two, new Set([`${ORIGIN}#score`])).libraries).toEqual([])
    expect(removalOf(two, undefined).libraries).toEqual([])
    expect(removalOf({ ...two, providedIntegrations: [], providedExtensions: [] } as SiteDataStatus, undefined).libraries).toEqual([`${ORIGIN}#adder`])
  })

  it('names the library of a site whose only other item is an extension: no integration of it stays, so the library goes', () => {
    const extensionOnly = { ...two, providedIntegrations: [], providedExtensions: [item('abcdefghijklmnopabcdefghijklmnop', 'Carried blocker', 'extension')] } as SiteDataStatus
    expect(removalOf(extensionOnly, new Set(['abcdefghijklmnopabcdefghijklmnop'])).names).toEqual(['Shared adder', 'Carried blocker'])
    expect(removalOf(extensionOnly, new Set()).names).toEqual(['Shared adder'])
  })

  it('names the library of a site that added nothing else, which no ticked item would take', () => {
    const libraryOnly = { ...two, providedIntegrations: [], providedExtensions: [] } as SiteDataStatus
    expect(removalOf(libraryOnly, undefined).names).toEqual(['Shared adder'])
    expect(deletedWords({ display: ORIGIN }, removalOf(libraryOnly, undefined).names)).toContain('Removed from your browser too: Shared adder.')
  })
})

describe('Web3sitesPart Delete that did not finish', () => {
  const later = 'Orivon could not remove the libraries and files, and tries again the next time it starts.'

  /** A part whose list answers with the site until `gone` is called (or the delete answered, when `leaves`), and whose delete answers `reply`. */
  function unfinished (reply: unknown, leaves = false) {
    let listed = true
    const request = vi.fn(async (domain: string, command: { type: string }) => {
      if (domain === 'apps') return { apps: listed ? [SITE] : [], identity: 'keychain' }
      if (command.type === 'delete') { if (leaves) listed = false; return reply }
      return { busy: null, filesFolder: 'none', private: false }
    })
    return { apps: new Web3sitesPart({ request } as unknown as OrivonInternal, () => {}), gone: () => { listed = false } }
  }

  async function pressTwice (apps: Web3sitesPart): Promise<void> {
    await apps.fetch()
    await apps.loadStatus(ORIGIN)
    await apps.pressDelete(ORIGIN)
    await apps.pressDelete(ORIGIN)
  }

  it('shows the words on the site\'s panel while the site is still listed, and says nothing on the list', async () => {
    const { apps } = unfinished({ ok: false, failed: [], later: [later] })
    await pressTwice(apps)
    expect(apps.dataProblem.get(ORIGIN)).toBe(`Orivon deleted the site. ${later}`)
    expect(apps.deleted.get('permissions')).toBeUndefined()
  })

  it('moves the words to the list when the site leaves it, since its panel goes with it', async () => {
    const { apps } = unfinished({ ok: false, failed: ['integrations'], later: [later] }, true)
    await pressTwice(apps)
    expect(apps.deleted.get('permissions')).toBe(`Deleted site.example, but not everything. Orivon could not remove: integrations. ${later}`)
    expect(apps.dataProblem.get(ORIGIN)).toBeUndefined()
  })

  it('forgets the delete at the first list read that still shows the site, so its leaving later does not write over a newer line', async () => {
    const { apps, gone } = unfinished({ ok: false, failed: [], later: [later] })
    await pressTwice(apps)
    apps.deleted.set('permissions', 'Deleted other.example.')
    gone()
    await apps.fetch()
    expect(apps.deleted.get('permissions')).toBe('Deleted other.example.')
  })

  it('does not count a list read that began before the delete was answered: the site may have left since', async () => {
    let listed = true
    let hold = false
    let release: () => void = () => {}
    const request = vi.fn(async (domain: string, command: { type: string }) => {
      if (domain === 'apps') {
        const answer = { apps: listed ? [SITE] : [], identity: 'keychain' }
        if (hold) { hold = false; await new Promise<void>((resolve) => { release = resolve }) }
        return answer
      }
      if (command.type === 'delete') { listed = false; return { ok: false, failed: [], later: [later] } }
      return { busy: null, filesFolder: 'none', private: false }
    })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})
    await apps.fetch()
    await apps.loadStatus(ORIGIN)
    await apps.pressDelete(ORIGIN)
    hold = true
    const stale = apps.fetch()
    await Promise.resolve()
    await apps.pressDelete(ORIGIN)
    release()
    await stale
    expect(apps.deleted.get('permissions')).toBe(`Deleted site.example, but not everything. ${later}`)
  })

  it('says nothing of an unfinished delete once the site is deleted again', async () => {
    const { apps } = unfinished({ ok: false, failed: [], later: [later] })
    await pressTwice(apps)
    await apps.pressDelete(ORIGIN)
    expect(apps.dataProblem.get(ORIGIN)).toBeUndefined()
  })
})

describe('Web3sitesPart Delete of a site that added something to the browser', () => {
  const EXTENSION = 'abcdefghijklmnopabcdefghijklmnop'
  const added: SiteDataStatus = {
    busy: null,
    filesFolder: 'none',
    private: false,
    providedIntegrations: [{ id: `${ORIGIN}#score`, name: 'Site score', typeWords: 'Web3 Score' }],
    providedExtensions: [{ id: EXTENSION, name: 'Carried blocker', typeWords: 'extension' }]
  }
  const deletes = (request: ReturnType<typeof vi.fn>): unknown[] => request.mock.calls.filter(([domain, command]) => domain === 'web3siteData' && (command as { type: string }).type === 'delete').map(([, command]) => command)

  async function armed () {
    const made = part((command) => command.type === 'status' ? added : { ok: true, failed: [] })
    await made.apps.fetch()
    await made.apps.loadStatus(ORIGIN)
    await made.apps.pressDelete(ORIGIN)
    return made
  }

  it('removes nothing of what the site added unless it was ticked', async () => {
    const { apps, request } = await armed()
    await apps.pressDelete(ORIGIN)
    expect(deletes(request)).toEqual([{ type: 'delete', origin: ORIGIN }])
    expect(apps.deleted.get('permissions')).toBe('Deleted site.example: its files, browser storage, permissions and offline copy.')
  })

  it('sends the ticked items by kind, and says what went with the site', async () => {
    const { apps, request } = await armed()
    apps.tick(ORIGIN, EXTENSION, true)
    await apps.pressDelete(ORIGIN)
    expect(deletes(request)).toEqual([{ type: 'delete', origin: ORIGIN, remove: { integrations: [], extensions: [EXTENSION], libraries: [], keptRecords: false } }])
    expect(apps.deleted.get('permissions')).toBe('Deleted site.example: its files, browser storage, permissions and offline copy. Removed from your browser too: Carried blocker.')
  })

  describe('with Swarm feeds', () => {
    async function armedWithFeeds () {
      const made = part((command) => command.type === 'status' ? { ...added, swarmFeeds: 2 } : { ok: true, failed: [] })
      await made.apps.fetch()
      await made.apps.loadStatus(ORIGIN)
      await made.apps.pressDelete(ORIGIN)
      return made
    }

    it('keeps their keys unless they were ticked', async () => {
      const { apps, request } = await armedWithFeeds()
      await apps.pressDelete(ORIGIN)
      expect(deletes(request)).toEqual([{ type: 'delete', origin: ORIGIN }])
    })

    it('sends the tick as feedKeys, and says that the keys went with the site', async () => {
      const { apps, request } = await armedWithFeeds()
      apps.tick(ORIGIN, FEED_KEYS_ID, true)
      await apps.pressDelete(ORIGIN)
      expect(deletes(request)).toEqual([{ type: 'delete', origin: ORIGIN, remove: { integrations: [], extensions: [], libraries: [], keptRecords: false, feedKeys: true } }])
      expect(apps.deleted.get('permissions')).toBe('Deleted site.example: its files, browser storage, permissions and offline copy. Removed from your browser too: the keys of its Swarm feeds.')
    })
  })

  it('drops a box that was unticked again, and forgets every tick when the Delete is armed anew', async () => {
    const { apps, request } = await armed()
    apps.tick(ORIGIN, `${ORIGIN}#score`, true)
    apps.tick(ORIGIN, `${ORIGIN}#score`, false)
    await apps.pressDelete(ORIGIN)
    expect(deletes(request)).toEqual([{ type: 'delete', origin: ORIGIN }])
    await apps.pressDelete(ORIGIN)
    apps.tick(ORIGIN, EXTENSION, true)
    vi.advanceTimersByTime(ARM_CHOICES_MS)
    expect(apps.armedDelete).toBeNull()
    await apps.pressDelete(ORIGIN)
    expect(apps.ticked.get(ORIGIN)).toEqual(new Set())
  })

  it('does not tick an item of a Delete that is not armed', async () => {
    const { apps } = part(() => added)
    await apps.fetch()
    await apps.loadStatus(ORIGIN)
    apps.tick(ORIGIN, EXTENSION, true)
    expect(apps.ticked.get(ORIGIN)).toBeUndefined()
  })

  it('waits longer for the second press than a site with nothing to choose, and each tick starts the wait over', async () => {
    const { apps } = await armed()
    vi.advanceTimersByTime(ARM_MS)
    expect(apps.armedDelete).toBe(ORIGIN)
    vi.advanceTimersByTime(ARM_CHOICES_MS - ARM_MS - 1)
    apps.tick(ORIGIN, EXTENSION, true)
    vi.advanceTimersByTime(ARM_CHOICES_MS - 1)
    expect(apps.armedDelete).toBe(ORIGIN)
    vi.advanceTimersByTime(1)
    expect(apps.armedDelete).toBeNull()
  })

  it('waits as long for a press made before the status came, once the status brings items to read', async () => {
    let answer: (status: SiteDataStatus) => void = () => {}
    const request = vi.fn(async (domain: string, command: { type: string }) => domain === 'apps' ? { apps: [SITE], identity: 'keychain' } : command.type === 'status' ? await new Promise<SiteDataStatus>((resolve) => { answer = resolve }) : { ok: true, failed: [] })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})
    await apps.fetch()
    const loading = apps.loadStatus(ORIGIN)
    await apps.pressDelete(ORIGIN)
    expect(apps.armedDelete).toBe(ORIGIN)
    vi.advanceTimersByTime(ARM_MS - 1)
    answer(added)
    await loading
    vi.advanceTimersByTime(ARM_CHOICES_MS - 1)
    expect(apps.armedDelete).toBe(ORIGIN)
    vi.advanceTimersByTime(1)
    expect(apps.armedDelete).toBeNull()
  })

  it('does not stretch the wait each time the status is read again', async () => {
    const { apps } = await armed()
    vi.advanceTimersByTime(ARM_CHOICES_MS - 1)
    await apps.loadStatus(ORIGIN)
    vi.advanceTimersByTime(1)
    expect(apps.armedDelete).toBeNull()
  })

  it('sends the ids of the libraries it showed with the last integration that goes, and the line after names them', async () => {
    const made = part((command) => command.type === 'status' ? { ...added, providedExtensions: [], libraries: [{ id: `${ORIGIN}#adder`, name: 'Shared adder' }] } : { ok: true, failed: [] })
    await made.apps.fetch()
    await made.apps.loadStatus(ORIGIN)
    await made.apps.pressDelete(ORIGIN)
    made.apps.tick(ORIGIN, `${ORIGIN}#score`, true)
    await made.apps.pressDelete(ORIGIN)
    expect(deletes(made.request)).toEqual([{ type: 'delete', origin: ORIGIN, remove: { integrations: [`${ORIGIN}#score`], extensions: [], libraries: [`${ORIGIN}#adder`], keptRecords: false } }])
    expect(made.apps.deleted.get('permissions')).toBe('Deleted site.example: its files, browser storage, permissions and offline copy. Removed from your browser too: Site score, Shared adder.')
  })

  it('waits as long for the second press on a site whose only line is its libraries, since there is something to read', async () => {
    const made = part((command) => command.type === 'status' ? { busy: null, filesFolder: 'none', private: false, providedIntegrations: [], providedExtensions: [], libraries: [{ id: `${ORIGIN}#adder`, name: 'Shared adder' }] } : { ok: true, failed: [] })
    await made.apps.fetch()
    await made.apps.loadStatus(ORIGIN)
    await made.apps.pressDelete(ORIGIN)
    vi.advanceTimersByTime(ARM_MS)
    expect(made.apps.armedDelete).toBe(ORIGIN)
    await made.apps.pressDelete(ORIGIN)
    expect(deletes(made.request)).toEqual([{ type: 'delete', origin: ORIGIN, remove: { integrations: [], extensions: [], libraries: [`${ORIGIN}#adder`], keptRecords: false } }])
  })

  it('sends the records this version cannot read as set aside while their box is ticked, which it is at first, and as spared once unticked', async () => {
    const withKept = part((command) => command.type === 'status' ? { ...added, providedExtensions: [], keptRecords: 2 } : { ok: true, failed: [] })
    await withKept.apps.fetch()
    await withKept.apps.loadStatus(ORIGIN)
    await withKept.apps.pressDelete(ORIGIN)
    expect(withKept.apps.ticked.get(ORIGIN)).toEqual(new Set(['kept-records']))
    await withKept.apps.pressDelete(ORIGIN)
    expect(deletes(withKept.request)).toEqual([{ type: 'delete', origin: ORIGIN, remove: { integrations: [], extensions: [], libraries: [], keptRecords: true } }])
    expect(withKept.apps.deleted.get('permissions')).toBe('Deleted site.example: its files, browser storage, permissions and offline copy. Removed from your browser too: 2 records this version of Orivon cannot read, set aside.')

    const spared = part((command) => command.type === 'status' ? { ...added, providedExtensions: [], keptRecords: 2 } : { ok: true, failed: [] })
    await spared.apps.fetch()
    await spared.apps.loadStatus(ORIGIN)
    await spared.apps.pressDelete(ORIGIN)
    spared.apps.tick(ORIGIN, 'kept-records', false)
    await spared.apps.pressDelete(ORIGIN)
    expect(deletes(spared.request)).toEqual([{ type: 'delete', origin: ORIGIN }])
  })

  it('sends only the ids still among the site\'s items: an item that went since is not asked for', async () => {
    const { apps, request } = await armed()
    apps.tick(ORIGIN, EXTENSION, true)
    apps.dataStatus.set(ORIGIN, { ...added, providedExtensions: [] })
    await apps.pressDelete(ORIGIN)
    expect(deletes(request)).toEqual([{ type: 'delete', origin: ORIGIN }])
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

describe('Web3sitesPart Import', () => {
  const status = { busy: null, filesFolder: 'exists', private: false }
  const folder = { ok: true, kind: 'folder', imported: { files: 214, bytes: 13_000_000 }, source: 'lounge-home' }
  const archive = { ok: true, kind: 'archive', imported: { files: 3, bytes: 20 }, source: 'a.orivon-site.zip', storage: 'imported', permissions: 3, notes: [], notUnderstood: 0 }

  it('asks main to import and says what came in and what did not, for a folder', async () => {
    const { apps, request } = part((command) => command.type === 'import' ? folder : status)
    await apps.importData(ORIGIN)
    expect(request).toHaveBeenCalledWith('web3siteData', { type: 'import', origin: ORIGIN })
    expect(apps.imported.get(ORIGIN)).toEqual({ lines: ['Imported 214 files (12 MB) from lounge-home. Browser storage from another app is not imported.'], offerOpen: false })
    expect(apps.importing.has(ORIGIN)).toBe(false)
  })

  it('says what an export brought back', async () => {
    const { apps } = part((command) => command.type === 'import' ? archive : status)
    await apps.importData(ORIGIN)
    expect(apps.imported.get(ORIGIN)?.lines).toEqual(['Imported its files, browser storage and 3 permissions from a.orivon-site.zip.'])
  })

  it('words each thing an export left undone, and offers to open a site kept offline where it was exported', () => {
    const lines = (over: object): readonly string[] => importedWords({ ...archive, ...over } as never).lines
    expect(lines({ permissions: 0, storage: 'not-in-export' })).toEqual(['Imported its files from a.orivon-site.zip.', 'Browser storage was not in this export.'])
    expect(lines({ permissions: 1, storage: 'busy' })).toEqual(['Imported its files and 1 permission from a.orivon-site.zip.', 'Its browser storage was not imported because the site was opened meanwhile. Close its tabs and import again.'])
    expect(lines({ storage: 'failed' })).toContain('Its browser storage could not be imported. Its files were.')
    expect(lines({ notUnderstood: 2 })).toContain('2 parts of this export need a newer Orivon and were not imported.')
    expect(lines({ notUnderstood: 1 })).toContain('1 part of this export needs a newer Orivon and was not imported.')
    expect(lines({ notes: ['permissions-not-registered'] })).toContain('Its permissions were not given back: open the site once, then import again to be asked.')
    const kept = importedWords({ ...archive, notes: ['kept-offline'] } as never)
    expect(kept.offerOpen).toBe(true)
    expect(kept.lines.at(-1)).toBe('It was kept offline where it was exported. Open it to keep it offline here.')
    expect(importedWords(archive as never).offerOpen).toBe(false)
  })

  it('says nothing when the person cancels, and clears the line of the last import', async () => {
    let reply: unknown = { ...folder, imported: { files: 1, bytes: 5 }, source: 'f' }
    const { apps } = part((command) => command.type === 'import' ? reply : status)
    await apps.importData(ORIGIN)
    expect(apps.imported.get(ORIGIN)?.lines).toEqual(['Imported 1 file (5 bytes) from f. Browser storage from another app is not imported.'])
    reply = { ok: false, reason: 'cancelled' }
    await apps.importData(ORIGIN)
    expect(apps.imported.has(ORIGIN)).toBe(false)
    expect(apps.dataProblem.has(ORIGIN)).toBe(false)
  })

  it('words each refusal', () => {
    expect(importFailureWords({ ok: false, reason: 'link', detail: 'sub/l' })).toBe('This folder holds a link to somewhere else (sub/l), which Orivon does not import.')
    expect(importFailureWords({ ok: false, reason: 'too-many' })).toBe('This folder holds more than 50 000 files or more than 1 GB.')
    expect(importFailureWords({ ok: false, reason: 'quota', detail: 1_048_576, size: 5 * 1_048_576 })).toBe('This site keeps no more than 1.0 MB; the import holds 5.0 MB.')
    expect(importFailureWords({ ok: false, reason: 'open' })).toBe('Close this site\'s tabs first.')
    expect(importFailureWords({ ok: false, reason: 'background' })).toBe('This site is still running in the background. Try again in a minute.')
    expect(importFailureWords({ ok: false, reason: 'other-origin', detail: 'https://other.example' }, 'site.example')).toBe('This export is from other.example, not site.example. Import it from that site\'s row.')
    expect(importFailureWords({ ok: false, reason: 'not-export' })).toBe('This is not an export made by Orivon.')
    expect(importFailureWords({ ok: false, reason: 'newer' })).toBe('This export was made by a newer Orivon and cannot be read here.')
    expect(importFailureWords({ ok: false, reason: 'damaged', detail: 'a path climbs out.' })).toBe('This export is damaged: a path climbs out.')
    expect(importFailureWords({ ok: false, reason: 'failed' })).toBe('Orivon could not import this. Try again.')
    expect(importFailureWords({ ok: false, reason: 'cancelled' })).toBeUndefined()
  })

  it('shows a refusal as a problem line with the site named from its row', async () => {
    const { apps } = part((command) => command.type === 'import' ? { ok: false, reason: 'other-origin', detail: 'https://other.example' } : status)
    await apps.fetch()
    await apps.importData(ORIGIN)
    expect(apps.dataProblem.get(ORIGIN)).toBe('This export is from other.example, not site.example. Import it from that site\'s row.')
  })

  it('treats a failed request as a failed import', async () => {
    const { apps } = part(() => { throw new Error('closed') })
    await apps.importData(ORIGIN)
    expect(apps.dataProblem.get(ORIGIN)).toBe('Orivon could not import this. Try again.')
  })

  it('does not start a second import of a site while one waits for its dialog', async () => {
    let release: (reply: unknown) => void = () => {}
    const { apps, request } = part((command) => command.type === 'import' ? new Promise((resolve) => { release = resolve }) : status)
    const first = apps.importData(ORIGIN)
    await apps.importData(ORIGIN)
    expect(request.mock.calls.filter(([, command]) => (command as { type: string }).type === 'import')).toHaveLength(1)
    release({ ok: false, reason: 'cancelled' })
    await first
  })

  it('asks main to open the site', async () => {
    const { apps, request } = part(() => ({ ok: true }))
    await apps.openSite(ORIGIN)
    expect(request).toHaveBeenCalledWith('web3siteData', { type: 'openSite', origin: ORIGIN })
  })

  it('is unavailable only in a private window, with the reason as its title', () => {
    expect(noImportWords({ busy: null, filesFolder: 'none', private: true })).toBe('Not available in a private window')
    expect(noImportWords({ busy: null, filesFolder: 'none', private: false })).toBeUndefined()
    expect(noImportWords(undefined)).toBeUndefined()
  })
})

describe('the records of the site this version cannot read, in the question of an armed Delete', () => {
  const site = { display: 'https://scoresite.eth' }
  const base = { busy: null, filesFolder: 'none', private: false, providedIntegrations: [{ id: `${ORIGIN}#score`, name: 'Site score', typeWords: 'Web3 Score' }], providedExtensions: [] } as SiteDataStatus
  const withKept = (records: number, extra: Partial<SiteDataStatus> = {}): SiteDataStatus => ({ ...base, ...extra, keptRecords: records })

  it('are a row after the integrations and extensions, counted in words, ticked at first', () => {
    const status = withKept(3)
    expect(deleteItems(status).map((each) => [each.kind, each.id, each.name])).toEqual([['integration', `${ORIGIN}#score`, 'Site score'], ['kept', KEPT_RECORDS_ID, '3 records this version of Orivon cannot read']])
    expect(deleteItems(withKept(1)).at(-1)?.name).toBe('1 record this version of Orivon cannot read')
    expect(firstTicked(status)).toEqual(new Set([KEPT_RECORDS_ID]))
    expect(firstTicked(base)).toEqual(new Set())
    expect(deleteItems(base).some((each) => each.kind === 'kept')).toBe(false)
  })

  it('are asked about alone for a site that added nothing else, in words that say what they hold', () => {
    const alone = withKept(2, { providedIntegrations: [] })
    expect(armedDeleteWords(site, alone)).toBe('Press again to delete. scoresite.eth has records this version of Orivon cannot read, which hold integrations of it:')
    expect(armedDeleteWords(site, withKept(2))).toContain('stay there unless you tick them')
  })

  it('go with a Delete that leaves them ticked, and stay with one that unticks them, and either way the words say what happens to what they held', () => {
    const status = withKept(2)
    expect(removalOf(status, firstTicked(status))).toMatchObject({ keptRecords: true, integrations: [], names: ['2 records this version of Orivon cannot read, set aside'] })
    expect(removalOf(status, new Set())).toMatchObject({ keptRecords: false, names: [] })
    expect(removalOf(status, undefined).keptRecords).toBe(false)
    expect(keptRecordsWords(site, status, firstTicked(status))).toContain('copies grants.json first, then sets them aside and takes back what the integrations they hold were given')
    expect(keptRecordsWords(site, status, new Set())).toContain('They stay as written, and so do the integrations they hold')
    expect(keptRecordsWords(site, base, new Set())).toBeUndefined()
  })

  it('say, when a record is kept for another site too, that setting it aside ends what that site\'s integration was given as well, and only when it is set aside', () => {
    const one = withKept(1, { alsoFor: ['https://other.example'] })
    expect(keptRecordsWords(site, one, firstTicked(one))).toContain('A record kept for this site also names https://other.example: setting it aside takes it from that site too, and ends what the integrations it holds there were given.')
    const two = withKept(2, { alsoFor: ['https://a.example', 'https://b.example'] })
    expect(keptRecordsWords(site, two, firstTicked(two))).toContain('also names https://a.example, https://b.example: setting it aside takes it from those sites too, and ends what the integrations it holds there were given.')
    expect(keptRecordsWords(site, one, new Set())).not.toContain('also names')
    expect(keptRecordsWords(site, withKept(1), firstTicked(withKept(1)))).not.toContain('also names')
    expect(keptRecordsWords(site, withKept(1, { alsoFor: [] }), firstTicked(withKept(1)))).not.toContain('also names')
  })

  it('do not stop the libraries of the site going with the last integration the person ticks, while they are set aside too', () => {
    const status = withKept(1, { libraries: [{ id: `${ORIGIN}#adder`, name: 'Shared adder' }] })
    expect(removalOf(status, new Set([`${ORIGIN}#score`, KEPT_RECORDS_ID])).libraries).toEqual([`${ORIGIN}#adder`])
    expect(libraryWords(site, status, new Set([`${ORIGIN}#score`, KEPT_RECORDS_ID]))).toContain('Its libraries go too')
  })

  it('keep the libraries of the site with it when the person unticks the records, and say the records are why', () => {
    const status = withKept(1, { libraries: [{ id: `${ORIGIN}#adder`, name: 'Shared adder' }] })
    expect(removalOf(status, new Set([`${ORIGIN}#score`])).libraries).toEqual([])
    expect(libraryWords(site, status, new Set([`${ORIGIN}#score`]))).toBe('Its libraries stay while the records of scoresite.eth that this version cannot read stay: Shared adder.')
  })

  it('say which file a copy is kept of: grants.json, installed.json, or both', () => {
    const copies = (keptRecords: number, keptRows: number): string | undefined => keptRecordsWords(site, { ...base, keptRecords, keptRows }, new Set([KEPT_RECORDS_ID]))
    expect(copies(2, 0)).toContain('copies grants.json first')
    expect(copies(2, 2)).toContain('copies installed.json first')
    expect(copies(3, 1)).toContain('copies grants.json and installed.json first')
  })
})

describe('the box that ends the site\'s id with a Delete', () => {
  const known: SiteDataStatus = { busy: null, filesFolder: 'exists', private: false, providedIntegrations: [], providedExtensions: [], libraries: [], knownToIntegrations: true }
  const unknown: SiteDataStatus = { busy: null, filesFolder: 'exists', private: false, providedIntegrations: [], providedExtensions: [], libraries: [] }
  const deletes = (request: ReturnType<typeof vi.fn>): unknown[] => request.mock.calls.filter(([domain, command]) => domain === 'web3siteData' && (command as { type: string }).type === 'delete').map(([, command]) => command)
  const armedFor = async (status: SiteDataStatus) => {
    const made = part((command) => command.type === 'status' ? status : { ok: true, failed: [] })
    await made.apps.fetch()
    await made.apps.loadStatus(ORIGIN)
    await made.apps.pressDelete(ORIGIN)
    return made
  }
  const site = { display: 'scoresite.eth' }

  it('is part of the question for a site some integration was handed an id for, and of none for a site no integration was', () => {
    expect(asksAboutId(known)).toBe(true)
    expect(hasDeleteQuestion(known)).toBe(true)
    expect(asksAboutId(unknown)).toBe(false)
    expect(hasDeleteQuestion(unknown)).toBe(false)
    expect(asksAboutId(undefined)).toBe(false)
    expect(armedDeleteWords(site, unknown)).toBeUndefined()
  })

  it('says over the rows that the integrations that know the site forget it with the Delete unless the person unticks the box, with and without the other things a site adds', () => {
    expect(armedDeleteWords(site, known)).toBe('Press again to delete. Integrations that know scoresite.eth forget it with the Delete unless you untick the last box:')
    expect(armedDeleteWords(site, { ...known, swarmFeeds: 1 })).toBe('Press again to delete. The keys of the Swarm feeds scoresite.eth publishes under stay on this computer unless you tick them. Without a key nobody can update that address again. Integrations that know scoresite.eth forget it with the Delete unless you untick the last box:')
    expect(armedDeleteWords(site, { ...known, libraries: [{ id: `${ORIGIN}#adder`, name: 'Shared adder' }] })).toBe('Press again to delete. The libraries scoresite.eth added to your browser go with it: Shared adder. Integrations that know scoresite.eth forget it with the Delete unless you untick the last box:')
  })

  it('says beside the box, ticked, that none will recognise the site when it is added again, and unticked, that every integration it used can', () => {
    expect(ID_ROW_WORDS).toBe('Forget it in every integration that knows it (what they kept for it goes with it)')
    expect(idWords(site, false)).toBe('Orivon ends the site\'s id and tells the integrations that know it to let go of what they kept under it. None will recognise scoresite.eth if you add it again.')
    expect(idWords(site, true)).toBe('Orivon keeps the site\'s id and tells the integrations nothing. What they kept for scoresite.eth stays, and every integration it used can recognise it if you add it again.')
    expect(`${ID_ROW_WORDS} ${idWords(site, true)} ${idWords(site, false)}`).not.toMatch(/IPFS|Swarm|address|feed|ipfs|swarm/)
  })

  it('is ticked when the Delete is armed, and the delete then says nothing of the id: it ends, as every Delete did', async () => {
    const made = await armedFor(known)
    expect(made.apps.idKept.has(ORIGIN)).toBe(false)
    await made.apps.pressDelete(ORIGIN)
    expect(deletes(made.request)).toEqual([{ type: 'delete', origin: ORIGIN }])
  })

  it('sends keepId once the box is unticked, with what else the person ticked, and ticks it again at the next arming', async () => {
    const made = part((command) => command.type === 'status' ? { ...known, keptRecords: 1 } : { ok: true, failed: [] })
    await made.apps.fetch()
    await made.apps.loadStatus(ORIGIN)
    await made.apps.pressDelete(ORIGIN)
    made.apps.tickId(ORIGIN, false)
    expect(made.apps.idKept.has(ORIGIN)).toBe(true)
    await made.apps.pressDelete(ORIGIN)
    expect(deletes(made.request)).toEqual([{ type: 'delete', origin: ORIGIN, remove: { integrations: [], extensions: [], libraries: [], keptRecords: true, keepId: true } }])
    expect(made.apps.idKept.has(ORIGIN)).toBe(false)
    await made.apps.pressDelete(ORIGIN)
    expect(made.apps.idKept.has(ORIGIN)).toBe(false)
  })

  it('sends only keepId when the box is the whole question and the person unticked it, and ticking it again sends nothing', async () => {
    const unticked = await armedFor(known)
    unticked.apps.tickId(ORIGIN, false)
    await unticked.apps.pressDelete(ORIGIN)
    expect(deletes(unticked.request)).toEqual([{ type: 'delete', origin: ORIGIN, remove: { integrations: [], extensions: [], libraries: [], keptRecords: false, keepId: true } }])
    const reticked = await armedFor(known)
    reticked.apps.tickId(ORIGIN, false)
    reticked.apps.tickId(ORIGIN, true)
    await reticked.apps.pressDelete(ORIGIN)
    expect(deletes(reticked.request)).toEqual([{ type: 'delete', origin: ORIGIN }])
  })

  it('forgets an untick when the wait for the second press runs out, so the next arming starts ticked, and keeps the Delete armed a while longer for each change', async () => {
    const made = await armedFor(known)
    made.apps.tickId(ORIGIN, false)
    vi.advanceTimersByTime(ARM_CHOICES_MS - 1)
    expect(made.apps.armedDelete).toBe(ORIGIN)
    vi.advanceTimersByTime(1)
    expect(made.apps.armedDelete).toBeNull()
    expect(made.apps.idKept.has(ORIGIN)).toBe(false)
  })

  it('is never sent for a site the box was not shown for, and a tick on a Delete that is not armed changes nothing', async () => {
    const made = await armedFor(unknown)
    made.apps.tickId(ORIGIN, false)
    await made.apps.pressDelete(ORIGIN)
    expect(deletes(made.request)).toEqual([{ type: 'delete', origin: ORIGIN }])
    const idle = part(() => ({ ok: true, failed: [] }))
    idle.apps.tickId(ORIGIN, false)
    expect(idle.apps.idKept.size).toBe(0)
  })
})
