import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ARM_CHOICES_MS, ARM_MS, Web3sitesPart } from '../settings/web3sites/web3sites-part.js'
import { addressesLine, addressesWords, armedDeleteWords, deletedWords, hasDeleteQuestion, removalOf } from '../settings/web3sites/web3sites-model.js'
import type { SiteDataStatus, SiteRow } from '../settings/web3sites/web3sites-model.js'
import type { OrivonInternal } from '../shared/bridge.js'

// The entry of the Delete question for the lasting IPFS addresses a site made: ticked unless the person unticks it, a count and never a name, and what
// the second press sends and says.

const ORIGIN = 'https://site.example'
/** What an armed Delete says first of every site. */
const FIRST = 'Press again to delete. What integrations keep for the site goes with it too, including lasting addresses, which can then never be updated again.'
const SITE = { origin: ORIGIN, appName: 'Site', display: ORIGIN, icon: null, keptOffline: null, capabilityRows: [], pickedPathRows: [], deviceRows: [], linkSchemes: [], storage: { filesBytes: 0, codeBytes: 0 }, route: { state: 'off', via: null, blocked: {} } } as SiteRow
const site = { display: 'https://scoresite.eth' }
const plain: SiteDataStatus = { busy: null, filesFolder: 'none', private: false }
const withAddresses = (count?: number): SiteDataStatus => ({ ...plain, lastingAddresses: count === undefined ? {} : { count } })
const score = { id: `${ORIGIN}#score`, name: 'Site score', typeWords: 'Web3 Score' }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the words of the lasting IPFS addresses in the Delete question', () => {
  it('says how many, and the sites published under them stop being updatable, and leaves the count out when the node could not say', () => {
    expect(addressesLine(withAddresses(3))).toBe('Its lasting IPFS addresses (3): the sites you published under them stop being updatable')
    expect(addressesLine(withAddresses())).toBe('Its lasting IPFS addresses: the sites you published under them stop being updatable')
    expect(addressesLine(withAddresses(0))).toBe('Its lasting IPFS addresses (0): the sites you published under them stop being updatable')
  })

  it('has no line for a site that made none, or when the status is not known yet', () => {
    expect(addressesLine(plain)).toBeUndefined()
    expect(addressesLine(undefined)).toBeUndefined()
  })

  it('says what happens to them, whether they stay or go', () => {
    expect(addressesWords(site, false)).toBe('Orivon deletes them from its IPFS node, and they cannot be made again.')
    expect(addressesWords(site, true)).toBe('They stay in Orivon\'s IPFS node, and scoresite.eth can use them again if you add it again.')
  })

  it('is a question to read on its own, and in the lines over the rows with the other items', () => {
    expect(hasDeleteQuestion(withAddresses(2))).toBe(true)
    expect(hasDeleteQuestion(plain)).toBe(false)
    expect(armedDeleteWords(site, withAddresses(2))).toBe(`${FIRST} scoresite.eth made lasting IPFS addresses on this computer, which go with it unless you untick them:`)
    expect(armedDeleteWords(site, { ...withAddresses(2), providedIntegrations: [score] })).toBe(`${FIRST} The integrations and extensions scoresite.eth added to your browser stay there unless you tick them, and its lasting IPFS addresses go unless you untick them:`)
    expect(armedDeleteWords(site, { ...withAddresses(2), libraries: [{ id: `${ORIGIN}#adder`, name: 'Shared adder' }] })).toBe(`${FIRST} The libraries scoresite.eth added to your browser go with it: Shared adder. Its lasting IPFS addresses go unless you untick them:`)
    expect(armedDeleteWords(site, { ...plain, providedIntegrations: [score] })).toBe(`${FIRST} The integrations and extensions scoresite.eth added to your browser stay there unless you tick them:`)
  })
})

describe('what a Delete removes of the lasting IPFS addresses', () => {
  it('takes them unless they were unticked, and names them with what went', () => {
    expect(removalOf(withAddresses(2), undefined)).toMatchObject({ addresses: true, names: ['its lasting IPFS addresses'] })
    expect(removalOf(withAddresses(2), undefined, true)).toMatchObject({ addresses: false, names: [] })
    expect(removalOf({ ...withAddresses(2), providedIntegrations: [score] }, new Set([score.id]))).toMatchObject({ addresses: true, integrations: [score.id], names: ['Site score', 'its lasting IPFS addresses'] })
    expect(deletedWords({ display: ORIGIN }, removalOf(withAddresses(2), undefined).names)).toBe('Deleted site.example: its files, browser storage, permissions and offline copy. Removed from your browser too: its lasting IPFS addresses.')
  })

  it('takes none of a site that made none, whatever was unticked', () => {
    expect(removalOf(plain, undefined).addresses).toBe(false)
    expect(removalOf(undefined, undefined).addresses).toBe(false)
  })
})

describe('Web3sitesPart Delete of a site that made lasting IPFS addresses', () => {
  const deletes = (request: ReturnType<typeof vi.fn>): unknown[] => request.mock.calls.filter(([domain, command]) => domain === 'web3siteData' && (command as { type: string }).type === 'delete').map(([, command]) => command)

  async function armed (status: SiteDataStatus = withAddresses(2)) {
    const request = vi.fn(async (domain: string, command: { type: string }) => domain === 'apps' ? { apps: [SITE], identity: 'keychain' } : command.type === 'status' ? status : { ok: true, failed: [] })
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})
    await apps.fetch()
    await apps.loadStatus(ORIGIN)
    await apps.pressDelete(ORIGIN)
    return { apps, request }
  }

  it('asks for them to go by default: nothing is ticked and the second press sends them', async () => {
    const { apps, request } = await armed()
    await apps.pressDelete(ORIGIN)
    expect(deletes(request)).toEqual([{ type: 'delete', origin: ORIGIN, remove: { integrations: [], extensions: [], libraries: [], keptRecords: false, addresses: true } }])
    expect(apps.deleted.get('permissions')).toBe('Deleted site.example: its files, browser storage, permissions and offline copy. Removed from your browser too: its lasting IPFS addresses.')
  })

  it('sends nothing of them once unticked, and leaves them out of what it says went', async () => {
    const { apps, request } = await armed()
    apps.tickAddresses(ORIGIN, false)
    expect(apps.addressesKept.has(ORIGIN)).toBe(true)
    await apps.pressDelete(ORIGIN)
    expect(deletes(request)).toEqual([{ type: 'delete', origin: ORIGIN }])
    expect(apps.deleted.get('permissions')).toBe('Deleted site.example: its files, browser storage, permissions and offline copy.')
  })

  it('takes them again when ticked again, and sends them with the ticked items', async () => {
    const { apps, request } = await armed({ ...withAddresses(2), providedIntegrations: [score] })
    apps.tickAddresses(ORIGIN, false)
    apps.tickAddresses(ORIGIN, true)
    apps.tick(ORIGIN, score.id, true)
    await apps.pressDelete(ORIGIN)
    expect(deletes(request)).toEqual([{ type: 'delete', origin: ORIGIN, remove: { integrations: [score.id], extensions: [], libraries: [], keptRecords: false, addresses: true } }])
  })

  it('forgets an unticking when the Delete is armed anew, and when the wait ends', async () => {
    const { apps } = await armed()
    apps.tickAddresses(ORIGIN, false)
    vi.advanceTimersByTime(ARM_CHOICES_MS)
    expect(apps.armedDelete).toBeNull()
    expect(apps.addressesKept.has(ORIGIN)).toBe(false)
    await apps.pressDelete(ORIGIN)
    apps.tickAddresses(ORIGIN, false)
    await apps.pressDelete(ORIGIN)
    await apps.pressDelete(ORIGIN)
    expect(apps.addressesKept.has(ORIGIN)).toBe(false)
  })

  it('does not untick for a Delete that is not armed', async () => {
    const request = vi.fn(async (domain: string) => domain === 'apps' ? { apps: [SITE], identity: 'keychain' } : withAddresses(2))
    const apps = new Web3sitesPart({ request } as unknown as OrivonInternal, () => {})
    await apps.fetch()
    await apps.loadStatus(ORIGIN)
    apps.tickAddresses(ORIGIN, false)
    expect(apps.addressesKept.has(ORIGIN)).toBe(false)
  })

  it('waits as long for the second press as any question with something to read, and each change starts the wait over', async () => {
    const { apps } = await armed()
    vi.advanceTimersByTime(ARM_MS)
    expect(apps.armedDelete).toBe(ORIGIN)
    vi.advanceTimersByTime(ARM_CHOICES_MS - ARM_MS - 1)
    apps.tickAddresses(ORIGIN, false)
    vi.advanceTimersByTime(ARM_CHOICES_MS - 1)
    expect(apps.armedDelete).toBe(ORIGIN)
    vi.advanceTimersByTime(1)
    expect(apps.armedDelete).toBeNull()
  })

  it('sends nothing of them for a site that made none', async () => {
    const { apps, request } = await armed(plain)
    await apps.pressDelete(ORIGIN)
    expect(deletes(request)).toEqual([{ type: 'delete', origin: ORIGIN }])
  })
})
