import { describe, expect, it, vi } from 'vitest'
import type { LinkSchemeIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { askEachTimeRow } from '../../integrations/builtins/link-schemes.js'
import { installed, seeded } from '../../integrations/tests/support.js'
import { linkReaderOver } from '../read-link.js'

const READER: LinkSchemeIntegration = { type: 'link-scheme', id: 'pay-links', name: 'Pay links', schemes: ['bitcoin'], opens: 'payment', entry: 'links.html' }
const ROW = seeded(askEachTimeRow('bitcoin'), installed(READER, 'bitcoin')).find((entry) => !entry.builtIn) as IntegrationEntry
const LINK = 'bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=0.001'

describe('the read of a payment link', () => {
  it('is asked of the row through the tunnel of the page that held the link, and with no tunnel for a page in none', async () => {
    const callInternal = vi.fn(async () => 'read')
    const read = linkReaderOver(() => ({ callInternal }), (id) => id === 7 ? 'socks5' : 'own')
    expect(await read(ROW, LINK, { id: 7 })).toBe('read')
    await read(ROW, LINK, { id: 8 })
    expect(callInternal.mock.calls.map((call: unknown[]) => [call[3], call[4]])).toEqual([[[LINK], { provider: ROW.principal, tunnel: 'socks5' }], [[LINK], { provider: ROW.principal }]])
  })

  it('is refused before the standards start', async () => {
    await expect(linkReaderOver(() => undefined, () => 'own')(ROW, LINK, { id: 8 })).rejects.toThrow('not started')
  })
})
