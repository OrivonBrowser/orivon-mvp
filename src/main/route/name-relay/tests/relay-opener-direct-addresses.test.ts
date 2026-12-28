// The relay's road for a connection the system sends direct, given a rule for which of the resolver's addresses may be dialled: the
// bridge's (a name on the internet never reaches this computer's network, a host the computer treats as local does), with a name handed
// to a proxy as a name for every other answer.

import { afterEach, describe, expect, it } from 'vitest'
import type { FrontTarget } from '../../front.js'
import { createRelayFailures, RelayRefusal } from '../relay-failures.js'
import { createRelayCarrier, NO_LOOKUP } from '../relay-opener.js'
import type { DirectAddresses } from '../relay-opener.js'
import { closeAll, keep, readBytes, startConnectProxy, startEcho } from '../../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'

afterEach(closeAll)

function targetOf (host: string, port: number): FrontTarget {
  return { host, port, url: `http://${host}:${String(port)}/`, signal: new AbortController().signal }
}

function carrierOver (options: { answer: string, direct: readonly string[], rule?: DirectAddresses }) {
  const judged: Array<{ host: string, found: readonly string[] }> = []
  const dialled: string[] = []
  const carry = createRelayCarrier({
    systemAnswer: async () => options.answer,
    ...NO_LOOKUP,
    lookupDirect: async (host) => { dialled.push(host); return options.direct },
    failures: createRelayFailures(),
    byName: true,
    ...(options.rule === undefined ? {} : { directAddresses: async (target, found) => { judged.push({ host: target.host, found }); return await options.rule!(target, found) } })
  })
  return { carry, judged, dialled }
}

describe('a connection the system sends direct, with a rule for the addresses', () => {
  it('dials the addresses the rule keeps, and the rule is shown the host and every address the resolver gave', async () => {
    const echo = await startEcho('hello')
    const { carry, judged } = carrierOver({ answer: 'DIRECT', direct: ['127.0.0.1', '203.0.113.7'], rule: async (_target, found) => found.filter((address) => address === '127.0.0.1') })
    const socket = keep(await carry(targetOf('site.example', echo.port)))
    socket.resume()
    expect(await readBytes(socket, 5)).toBe('hello')
    expect(judged).toEqual([{ host: 'site.example', found: ['127.0.0.1', '203.0.113.7'] }])
  })

  it('refuses a name whose every address the rule drops, with the word for an address that is this computer\'s own, and dials nothing', async () => {
    const echo = await startEcho('hello')
    const { carry } = carrierOver({ answer: 'DIRECT', direct: ['127.0.0.1'], rule: async () => [] })
    const error = await carry(targetOf('rebind.example', echo.port)).then(() => undefined, (caught: unknown) => caught)
    expect(error).toBeInstanceOf(RelayRefusal)
    expect((error as RelayRefusal).word).toBe('inside')
    expect((error as RelayRefusal).status).toBe(403)
    expect(echo.connections()).toBe(0)
  })

  it('fails closed when the rule itself fails', async () => {
    const echo = await startEcho('hello')
    const { carry } = carrierOver({ answer: 'DIRECT', direct: ['127.0.0.1'], rule: async () => { throw new Error('no') } })
    const error = await carry(targetOf('rebind.example', echo.port)).then(() => undefined, (caught: unknown) => caught)
    expect((error as RelayRefusal).word).toBe('inside')
    expect(echo.connections()).toBe(0)
  })

  it('does not judge an address it was given as an address, and an IP literal is judged as an address of that host', async () => {
    const echo = await startEcho('hello')
    const { carry, judged } = carrierOver({ answer: 'DIRECT', direct: [], rule: async (_target, found) => found })
    keep(await carry(targetOf('127.0.0.1', echo.port)))
    expect(judged).toEqual([{ host: '127.0.0.1', found: ['127.0.0.1'] }])
    const pinned = keep(await carry(targetOf('anything.example', echo.port), { pinned: ['127.0.0.1'] }))
    expect(pinned.destroyed).toBe(false)
    expect(judged).toHaveLength(1)
  })

  it('hands a proxy the name, never asks the rule, and looks nothing up, for an answer that names a proxy', async () => {
    const echo = await startEcho('hello')
    const proxy = await startConnectProxy({ byName: true, targets: { 'shop.example:443': echo.port } })
    const { carry, judged, dialled } = carrierOver({ answer: `PROXY 127.0.0.1:${String(proxy.port)}`, direct: ['127.0.0.1'], rule: async (_target, found) => found })
    keep(await carry(targetOf('shop.example', 443)))
    expect(proxy.seen.map((one) => one.requestLine)).toEqual(['CONNECT shop.example:443 HTTP/1.1'])
    expect(judged).toEqual([])
    expect(dialled).toEqual([])
  })
})
