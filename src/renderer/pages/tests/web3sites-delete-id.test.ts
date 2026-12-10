import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ARM_CHOICES_MS, Web3sitesPart } from '../settings/web3sites/web3sites-part.js'
import { ID_ROW_WORDS, armedDeleteWords, asksAboutId, hasDeleteQuestion, idWords } from '../settings/web3sites/web3sites-model.js'
import type { SiteDataStatus, SiteRow } from '../settings/web3sites/web3sites-model.js'
import type { OrivonInternal } from '../shared/bridge.js'

// The box of the armed Delete that ends the site's id: shown for a site some integration was handed an id for, ticked at first, and what the second press sends.

const ORIGIN = 'https://site.example'
const SITE = { origin: ORIGIN, appName: 'Site', display: ORIGIN, icon: null, keptOffline: null, capabilityRows: [], pickedPathRows: [], deviceRows: [], linkSchemes: [], storage: { filesBytes: 0, codeBytes: 0 }, route: { state: 'off', via: null, blocked: {} } } as SiteRow

function part (data: (command: { type: string }) => unknown): { apps: Web3sitesPart, request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(async (domain: string, command: { type: string }) => domain === 'apps' ? { apps: [SITE], identity: 'keychain' } : data(command))
  return { apps: new Web3sitesPart({ request } as unknown as OrivonInternal, () => {}), request }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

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
