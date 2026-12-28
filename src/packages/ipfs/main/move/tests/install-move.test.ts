import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../../../broker/policy/principal.js'
import { clearHostOffers, hostOfferOf } from '../../../../../main/integration-host/host-offer-hook.js'
import { lendCarries } from '../../../../../main/integration-host/install-carries.js'
import { originOf } from '../../../../../main/integrations/install-entry-points.js'
import { IPFS_PACKET } from '../../../listing.js'
import { EARLIER_NODE_FOLDER } from '../../../earlier-node.js'
import { IPFS_NODE_DECLARATION_ID } from '../../../node/declaration.js'

vi.mock('electron', async () => ({ safeStorage: (await import('../../../../../main/passwords/dev-password-storage.js')).createFakeKeyring() }))

const principal = integrationPrincipal(originOf(IPFS_PACKET), IPFS_NODE_DECLARATION_ID)!
const live = { secrets: { encrypt: async (_principal: string, plain: Uint8Array) => plain, decrypt: async (_principal: string, sealed: Uint8Array) => sealed } } as unknown as ReturnType<Parameters<typeof lendCarries>[0]['broker']>

let folder: string | undefined
afterEach(() => {
  clearHostOffers()
  if (folder !== undefined) rmSync(folder, { recursive: true, force: true })
  folder = undefined
})

describe('the earlier node, carried into the node page by the packet listing', () => {
  it('lends the node declaration\'s page the earlier node\'s folder under its own name', async () => {
    folder = mkdtempSync(join(tmpdir(), 'orivon-ipfs-carry-'))
    mkdirSync(join(folder, EARLIER_NODE_FOLDER), { recursive: true })
    writeFileSync(join(folder, EARLIER_NODE_FOLDER, 'blocks.db'), 'blocks')
    lendCarries({ folder, isPrivate: false, broker: () => live })
    expect(await hostOfferOf(principal)!()).toMatchObject({ offered: { files: [{ path: `${EARLIER_NODE_FOLDER}/blocks.db`, size: 6 }] } })
  })

  it('lends nothing in a private session', () => {
    lendCarries({ folder: '/profile', isPrivate: true, broker: () => live })
    expect(hostOfferOf(principal)).toBeUndefined()
  })
})
