import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../../../broker/policy/principal.js'
import { clearHostOffers, hostOfferOf } from '../../../../../main/integration-host/host-offer-hook.js'
import { IPFS_NODE_DECLARATION_ID } from '../../../node/declaration.js'
import { lendPreviousNode } from '../install-move.js'

vi.mock('electron', () => ({ safeStorage: {} }))

const ORIGIN = 'https://ipfs.example'
const principal = integrationPrincipal(ORIGIN, IPFS_NODE_DECLARATION_ID)!
const broker = (): undefined => undefined

afterEach(() => { clearHostOffers() })

describe('lending the earlier node to the node page', () => {
  it('lends it to the node declaration\'s principal in a profile', () => {
    lendPreviousNode({ folder: '/profile', isPrivate: false, origin: ORIGIN, broker })
    expect(hostOfferOf(principal)).toBeTypeOf('function')
    expect(hostOfferOf(integrationPrincipal(ORIGIN, 'other')!)).toBeUndefined()
  })

  it('moves nothing in a private session, and nothing without a profile folder', () => {
    lendPreviousNode({ folder: '/profile', isPrivate: true, origin: ORIGIN, broker })
    lendPreviousNode({ folder: undefined, isPrivate: false, origin: ORIGIN, broker })
    expect(hostOfferOf(principal)).toBeUndefined()
  })
})
