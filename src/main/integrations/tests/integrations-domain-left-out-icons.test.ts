// The icons the Integrations list sends for the Accounts a private window leaves out, which its list draws beside their names as not available there.
import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { integrationsDomain } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { PageList } from '../page-rows.js'
import { installed, profile, seeded } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const URL = 'data:image/png;base64,iVBORw0KGgo='

describe('the integrations domain: the icons of the Accounts a private window leaves out', () => {
  const [left] = seeded(installed({ type: 'account', id: 'keys', name: 'Keys of mine', icon: 'mark.png', descriptors: [descriptor] }, 'account'))
  const privateService = { ...createIntegrationsService({ userData: profile(), privateSession: true, log: () => {} }), leftOutAccounts: () => left === undefined ? [] : [left] }
  const listOf = async (iconsOf: (entries: readonly IntegrationEntry[]) => Promise<ReadonlyMap<string, string>>): Promise<PageList> => {
    const domain = integrationsDomain({ service: privateService, modules: [], iconsOf })
    return await domain.handle({ type: 'list' }, caller) as PageList
  }

  it('asks for them with the rows the window runs, and sends each by its row id, so the row wears the mark its package carries', async () => {
    const iconsOf = vi.fn(async (asked: readonly IntegrationEntry[]) => new Map(asked.filter((row) => row.id === left?.id).map((row) => [row.id, URL] as const)))
    expect((await listOf(iconsOf)).icons).toEqual({ [left?.id ?? '']: URL })
    expect(iconsOf.mock.calls[0]?.[0].map((row) => row.id)).toContain(left?.id)
  })

  it('sends none when the read finds none', async () => {
    expect(await listOf(async () => new Map())).not.toHaveProperty('icons')
  })
})
