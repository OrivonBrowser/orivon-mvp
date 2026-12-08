// The package lends its node's host the person's earlier choice of opening a port on the router, and the host's own answer carries it as the browser's setting holds it, at each ask.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../../broker/policy/principal.js'
import { clearHostOffers, hostValuesOf } from '../../../../../main/integration-host/host-offer-hook.js'
import { withValues } from '../../../../../main/integration-host/host-offer.js'
import type { AppRequestHandler } from '../../../../../loader/serve/serve.js'
import { IPFS_DECLARATION_ID } from '../../../integration/declaration.js'
import { IPFS_NODE_DECLARATION_ID } from '../../../node/declaration.js'
import { ROUTER_PORT_OFF, ROUTER_PORT_ON, ROUTER_PORT_VALUE } from '../../../router-port-offer.js'
import { earlierOpenPortValues, lendEarlierOpenPort } from '../earlier-open-port.js'

const ORIGIN = 'https://ipfs.example'
const NOTHING: AppRequestHandler = async () => new Response('the bundle', { status: 200 })

afterEach(() => { clearHostOffers() })

describe('the earlier choice of opening a port lent to the node', () => {
  it('is lent to the node\'s host and to no other host of the package', () => {
    lendEarlierOpenPort(ORIGIN)
    expect(hostValuesOf(integrationPrincipal(ORIGIN, IPFS_NODE_DECLARATION_ID) ?? '')?.()).toEqual({ [ROUTER_PORT_VALUE]: ROUTER_PORT_ON })
    expect(hostValuesOf(integrationPrincipal(ORIGIN, IPFS_DECLARATION_ID) ?? '')).toBeUndefined()
  })

  it('is the choice as it stands at each ask, in the answer of a host that was already running: on when the browser holds none, off when its setting was turned off', async () => {
    let earlier: boolean | undefined
    const handler = withValues(NOTHING, ORIGIN, earlierOpenPortValues(() => earlier ?? true))
    const valuesOf = async (): Promise<unknown> => await (await handler(new Request(`${ORIGIN}/.orivon-offer/values`))).json()
    expect(await valuesOf()).toEqual({ values: { [ROUTER_PORT_VALUE]: ROUTER_PORT_ON } })
    earlier = false
    expect(await valuesOf()).toEqual({ values: { [ROUTER_PORT_VALUE]: ROUTER_PORT_OFF } })
    earlier = true
    expect(await valuesOf()).toEqual({ values: { [ROUTER_PORT_VALUE]: ROUTER_PORT_ON } })
  })

  it('is no more than that text: nothing of the lookup switch or of what is kept announced', () => {
    expect(Object.keys(earlierOpenPortValues()())).toEqual([ROUTER_PORT_VALUE])
    expect(earlierOpenPortValues(() => false)()).toEqual({ [ROUTER_PORT_VALUE]: ROUTER_PORT_OFF })
  })
})
