import { describe, expect, it } from 'vitest'
import type { InternalCaller } from '../../pages/internal-ipc.js'
import { web3Domain } from '../web3-domain.js'
import type { LightClientView } from '../status-view.js'

const CALLER = {} as InternalCaller
const ORDER = [{ id: 'owner', mode: 'on', name: 'Site Owner Default' }, { id: 'http', mode: 'off', name: 'HTTP The site\'s server' }] as const
const VIEW: LightClientView = { state: 'synced', summary: 'In step with the chain.', checkpoint: 'c', about: 'a', endpoints: [] }

describe('the web3 domain', () => {
  it('says how the light client is, and what is chosen now', () => {
    let enabled = true
    const domain = web3Domain({ loadOrder: () => ORDER, view: () => VIEW, enabled: () => enabled, forcedOff: () => false })
    expect(domain.handle({ type: 'status' }, CALLER)).toEqual({ view: VIEW, enabled: true, forcedOff: false, loadOrder: ORDER })
    enabled = false
    expect(domain.handle({ type: 'status' }, CALLER)).toMatchObject({ enabled: false })
  })

  it('gives the load order as it stands each time it is asked, for Settings to summarise', () => {
    let order: readonly { id: string, mode: string, name: string }[] = ORDER
    const domain = web3Domain({ loadOrder: () => order as typeof ORDER, view: () => VIEW, enabled: () => true, forcedOff: () => false })
    expect(domain.handle({ type: 'status' }, CALLER)).toMatchObject({ loadOrder: ORDER })
    order = [{ id: 'owner', mode: 'off', name: 'Site Owner Default' }]
    expect(domain.handle({ type: 'status' }, CALLER)).toMatchObject({ loadOrder: order })
  })

  it('is for Settings only, and answers nothing else', () => {
    const domain = web3Domain({ loadOrder: () => ORDER, view: () => VIEW, enabled: () => true, forcedOff: () => true })
    expect(domain.pages).toEqual(['settings'])
    expect(domain.handle({ type: 'switch-off' }, CALLER)).toBeUndefined()
    expect(domain.handle(null, CALLER)).toBeUndefined()
    expect(domain.handle({ type: 'status' }, CALLER)).toMatchObject({ forcedOff: true })
  })
})
