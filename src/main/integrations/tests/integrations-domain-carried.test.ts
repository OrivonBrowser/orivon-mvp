import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import type { Integration } from '../../../contracts/index.js'
import { integrationsDomain } from '../integrations-domain.js'
import type { PageList } from '../page-rows.js'
import { createIntegrationsService } from '../integrations-service.js'
import { cryptoDeclaration, grantFor, installed, OTHER_ORIGIN, ORIGIN, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }

/** The list the domain answers, with `carried` as the question whether the build's list pairs an origin with a package it carries (absent: none does). */
async function listWith (service: ReturnType<typeof createIntegrationsService>, carried?: (origin: string) => boolean): Promise<PageList> {
  const domain = integrationsDomain({ service, modules: [], remove: async () => ({ ok: false, reason: 'unknown' }), ...(carried === undefined ? {} : { detail: { carried } as never }) })
  return await domain.handle({ type: 'list' }, caller) as PageList
}

describe('the integrations domain: which rows say how they were checked', () => {
  it('marks an installed Crypto or Address list of a package the build carries, with a record that holds no count of tests, as came with the browser, and a row that earned the mark as verified, and nothing else', async () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const carried = cryptoDeclaration('carried', ['NOSTR_0_1'])
    const counted = cryptoDeclaration('counted', ['NOSTR_0_1'])
    const noRecord = cryptoDeclaration('no-record', ['NOSTR_0_1'])
    const elsewhere = cryptoDeclaration('elsewhere', ['NOSTR_0_1'])
    const lists: Integration = { type: 'address-list', id: 'lists', name: 'LISTS', codes: ['ETH_0_1'] }
    for (const declaration of [carried, counted, noRecord, lists]) expect(service.install(installed(declaration, declaration.type === 'crypto' ? 'NOSTR_0_1' : 'ETH_0_1', OTHER_ORIGIN)).ok).toBe(true)
    expect(service.install(installed(elsewhere, 'NOSTR_0_1', ORIGIN)).ok).toBe(true)
    service.grants.put(grantFor(carried, OTHER_ORIGIN))
    service.grants.put(grantFor(lists, OTHER_ORIGIN))
    service.grants.put(grantFor(elsewhere, ORIGIN))
    service.grants.put(grantFor(counted, OTHER_ORIGIN, { conformance: { at: 1, skipped: 0, ran: 12, passed: 12, answered: 8, failed: [] } }))
    const list = await listWith(service, (origin) => origin === OTHER_ORIGIN)
    expect(list.rows.filter((row) => row.cameWithBrowser === true).map((row) => row.name)).toEqual(['CARRIED', 'LISTS'])
    expect(list.rows.filter((row) => row.verified === true).map((row) => row.name)).toEqual(['COUNTED'])
    expect((await listWith(service)).rows.some((row) => row.cameWithBrowser === true)).toBe(false)
  })
})
