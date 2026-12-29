import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { add, replaceActive } from '../../../integrations/registry-edit.js'
import { integrationsDomain } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import { ORIGIN, cryptoDeclaration, installed, profile } from './support.js'

const SHIPPED = 'https://shipped.example'
const caller = { id: 1 } as unknown as WebContents

describe('the way back to the Crypto a shipped package brought', () => {
  it('asks what making it the default asks', async () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {}, own: (row) => row.builtIn || row.origin === SHIPPED })
    expect(service.change((rows) => add(rows, installed(cryptoDeclaration('ours', ['BTC_0_1']), 'BTC_0_1', SHIPPED))).ok).toBe(true)
    expect(service.change((rows) => add(rows, installed(cryptoDeclaration('theirs', ['BTC_0_1']), 'BTC_0_1'))).ok).toBe(true)
    expect(service.change((rows) => replaceActive(rows, { id: `${ORIGIN}#theirs`, key: 'BTC_0_1' })).ok).toBe(true)
    const useCrypto = vi.fn(async () => ({ ok: true as const }))
    const domain = integrationsDomain({ service, modules: [], remove: async () => ({ ok: false, reason: 'unknown' }), useCrypto })
    expect(await domain.handle({ type: 'backToBuiltIn', kind: 'crypto', key: 'BTC_0_1' }, caller as never)).toEqual({ ok: true })
    expect(useCrypto).toHaveBeenCalledWith({ id: `${SHIPPED}#ours`, key: 'BTC_0_1' }, expect.anything())
  })
})
