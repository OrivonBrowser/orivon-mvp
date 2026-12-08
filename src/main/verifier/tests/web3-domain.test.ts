import { describe, expect, it } from 'vitest'
import type { InternalCaller } from '../../pages/internal-ipc.js'
import { web3Domain } from '../web3-domain.js'
import type { LightClientView } from '../status-view.js'

const CALLER = {} as InternalCaller
const ORDER = [{ id: 'owner', mode: 'on', name: 'Site Owner Default' }, { id: 'http', mode: 'off', name: 'HTTP The site\'s server' }] as const
const VIEW: LightClientView = { gnosis: { state: 'synced', summary: 'In step with the chain.' } as unknown as NonNullable<LightClientView['gnosis']>, endpoints: [] }

describe('the web3 domain', () => {
  it('says how the light client is, with the load order', () => {
    const domain = web3Domain({ loadOrder: () => ORDER, view: () => VIEW })
    expect(domain.handle({ type: 'status' }, CALLER)).toEqual({ view: VIEW, loadOrder: ORDER })
  })

  it('gives the load order as it stands each time it is asked, for Settings to summarise', () => {
    let order: readonly { id: string, mode: string, name: string }[] = ORDER
    const domain = web3Domain({ loadOrder: () => order as typeof ORDER, view: () => VIEW })
    expect(domain.handle({ type: 'status' }, CALLER)).toMatchObject({ loadOrder: ORDER })
    order = [{ id: 'owner', mode: 'off', name: 'Site Owner Default' }]
    expect(domain.handle({ type: 'status' }, CALLER)).toMatchObject({ loadOrder: order })
  })

  it('is for Settings only, and answers nothing else', () => {
    const domain = web3Domain({ loadOrder: () => ORDER, view: () => VIEW })
    expect(domain.pages).toEqual(['settings'])
    expect(domain.handle({ type: 'switch-off' }, CALLER)).toBeUndefined()
    expect(domain.handle(null, CALLER)).toBeUndefined()
    expect(domain.handle({ type: 'status' }, CALLER)).toMatchObject({ view: VIEW })
  })
})
