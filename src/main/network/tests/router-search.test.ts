// The search for a UPnP router reads a gateway's answer to it and ignores every other datagram.

import { createSocket } from 'node:dgram'
import { afterEach, describe, expect, it } from 'vitest'
import { GATEWAY_DEVICE, locationOf, searchGateways } from '../router-search.js'

const reply = (headers: Record<string, string>, status = 'HTTP/1.1 200 OK'): Buffer =>
  Buffer.from([status, ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`), '', ''].join('\r\n'))
const good = { ST: GATEWAY_DEVICE, LOCATION: 'http://192.168.1.1:5000/rootDesc.xml' }

const closing: Array<() => void> = []
afterEach(() => { closing.splice(0).forEach((close) => { close() }) })

describe('a reply to the search', () => {
  it('names the description of a gateway, whatever the case of its header names', () => {
    expect(locationOf(reply(good))?.href).toBe(good.LOCATION)
    expect(locationOf(reply({ st: GATEWAY_DEVICE, Location: good.LOCATION }))?.href).toBe(good.LOCATION)
  })

  it('is ignored when it is not the answer to this search', () => {
    for (const other of [reply(good, 'NOTIFY * HTTP/1.1'), reply(good, 'whatever'), reply({ ...good, ST: 'urn:schemas-upnp-org:device:Basic:1' }),
      reply({ ST: GATEWAY_DEVICE }), reply({ ...good, LOCATION: 'file:///etc/x' }), Buffer.from([0, 1, 2]), Buffer.alloc(0)]) {
      expect(locationOf(other)).toBeUndefined()
    }
  })

  it('is found once over the network, and the search ends with its signal', async () => {
    const router = createSocket('udp4')
    closing.push(() => { router.close() })
    router.on('message', (_message, from) => {
      for (const datagram of [Buffer.from('nonsense'), reply(good), reply(good)]) router.send(datagram, from.port, from.address)
    })
    await new Promise<void>((resolve) => { router.bind(0, '127.0.0.1', resolve) })
    const found: string[] = []
    for await (const url of searchGateways(AbortSignal.timeout(500), { target: { address: '127.0.0.1', port: router.address().port }, sources: ['127.0.0.1'] })) found.push(url.href)
    expect(found).toEqual([good.LOCATION])
  })
})
