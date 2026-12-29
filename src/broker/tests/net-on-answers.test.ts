// `netOn({ checkResolvedAnswers })`: the net of a host instance holds a name-bound `connectSecure` to what the name resolves to, so a name that only a
// wildcard pattern covers cannot be pointed at this computer or the person's network (security-model.md T12). `localhost` and an address a pattern names are the
// grant saying that place is meant; a pattern that names a host never vouches for a private answer, as for `connect`. The broker's own `net`, which a site's
// sockets go through, keeps the split-horizon acceptance (A245).

import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okSecureSocket, okSocket as okSocketFor } from './index.test-helpers.js'
import { recordedRoute } from './net-route.test-helpers.js'
import { createBroker } from '../index.js'
import type { CreateBrokerOptions, DialSecure, SecureDialTarget } from '../broker-contracts.js'

/** What a host of a node declares: the internet over https, this computer, a named host, and one address of the person's network. */
const GRANTED = ['*:443', 'localhost:*', 'nas.example:443', '192.168.1.10:443']

/** The address a fake-IP proxy's tunnel interface holds on this computer. */
const TUNNEL = '198.18.0.1'

async function granted (resolve: CreateBrokerOptions['resolve'], deps: Partial<CreateBrokerOptions> = {}) {
  const dialed: SecureDialTarget[] = []
  const dialSecure: DialSecure = async (target) => {
    dialed.push(target)
    return okSecureSocket()
  }
  const broker = createBroker(baseDeps({ dialSecure, resolve, ...deps }))
  broker.registerApp(APP, manifestWith({ net: { https: { connect: GRANTED } } }))
  await broker.grant(APP, 'https.connect', GRANTED)
  return { broker, dialed, instance: broker.netOn({ checkResolvedAnswers: true, ownAddress: (address) => address === TUNNEL }) }
}

/** What a name that does not exist is answered with. */
const MISSING = { code: 'unreachable', platformCode: 'net::ERR_NAME_NOT_RESOLVED' }

const resolvesTo = (answers: readonly string[]): CreateBrokerOptions['resolve'] => vi.fn(async () => answers)

describe('a server the person named as remote', () => {
  it('is refused when its name answers a private address, and nothing is dialled', async () => {
    const { instance, dialed } = await granted(resolvesTo(['192.168.1.20']))

    const error = await rejection(instance.connectSecure(APP, { host: 'rpc.example', port: 443 }))

    expect(error).toMatchObject({ ...MISSING, message: 'could not resolve rpc.example' })
    expect(dialed).toEqual([])
  })

  it.each([['loopback', '127.0.0.1'], ['link-local', '169.254.169.254'], ['unique-local', 'fd00::5'], ['carrier-grade', '100.64.0.9']])('is refused for a %s answer', async (_kind, answer) => {
    const { instance, dialed } = await granted(resolvesTo([answer]))

    expect(await rejection(instance.connectSecure(APP, { host: 'rpc.example', port: 443 }))).toMatchObject(MISSING)
    expect(dialed).toEqual([])
  })

  it('is refused for a private answer an address of the home network gives, whatever the wildcard says', async () => {
    const { instance, dialed } = await granted(resolvesTo(['192.168.1.5']))

    expect(await rejection(instance.connectSecure(APP, { host: 'rpc.example', port: 443 }))).toMatchObject(MISSING)
    expect(dialed).toEqual([])
  })

  it('is refused whole when one answer of several is private, so a name that answers both is never dialled', async () => {
    const { instance, dialed } = await granted(resolvesTo(['93.184.216.34', '10.0.0.7']))

    expect(await rejection(instance.connectSecure(APP, { host: 'rpc.example', port: 443 }))).toMatchObject(MISSING)
    expect(dialed).toEqual([])
  })

  it('connects when every answer is public, dialling the checked addresses under the name', async () => {
    const resolve = resolvesTo(['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'])
    const { instance, dialed } = await granted(resolve)

    await instance.connectSecure(APP, { host: 'rpc.example', port: 443 })

    expect(resolve).toHaveBeenCalledTimes(1)
    expect(dialed).toEqual([{ host: 'rpc.example', port: 443, addresses: ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'], computerRoots: true }])
  })

  it('resolves the name at every dial, so one that answered a public address and is then pointed at this computer is refused at the next dial, and only the first reached a socket', async () => {
    const answers = [['93.184.216.34'], ['127.0.0.1'], ['93.184.216.34', '192.168.1.20']]
    const resolve = vi.fn(async () => answers.shift() ?? [])
    const { instance, dialed } = await granted(resolve)

    await instance.connectSecure(APP, { host: 'moves.example', port: 443 })
    for (let again = 0; again < 2; again += 1) expect(await rejection(instance.connectSecure(APP, { host: 'moves.example', port: 443 }))).toMatchObject(MISSING)

    expect(resolve).toHaveBeenCalledTimes(3)
    expect(dialed).toEqual([{ host: 'moves.example', port: 443, addresses: ['93.184.216.34'], computerRoots: true }])
  })

  it('is refused when the name answers nothing', async () => {
    const { instance, dialed } = await granted(resolvesTo([]))

    expect(await rejection(instance.connectSecure(APP, { host: 'rpc.example', port: 443 }))).toMatchObject(MISSING)
    expect(dialed).toEqual([])
  })
})

describe('a place the grant names', () => {
  it('connects to localhost, which a pattern names, without the name being resolved', async () => {
    const resolve = resolvesTo(['203.0.113.9'])
    const { instance, dialed } = await granted(resolve)

    await instance.connectSecure(APP, { host: 'localhost', port: 8545 })

    expect(resolve).not.toHaveBeenCalled()
    expect(dialed).toHaveLength(1)
    expect(dialed[0]?.addresses?.every((address) => address === '127.0.0.1' || address === '::1')).toBe(true)
  })

  it('connects to a name that answers the address a pattern names, and to that address itself', async () => {
    const { instance, dialed } = await granted(resolvesTo(['192.168.1.10']))

    await instance.connectSecure(APP, { host: 'node.example', port: 443 })
    await instance.connectSecure(APP, { host: '192.168.1.10', port: 443 })

    expect(dialed).toEqual([{ host: 'node.example', port: 443, addresses: ['192.168.1.10'] }, { host: '192.168.1.10', port: 443 }])
  })

  it('refuses a name a pattern names when it answers a private address: a host name never vouches for one', async () => {
    const { instance, dialed } = await granted(resolvesTo(['192.168.1.20']))

    expect(await rejection(instance.connectSecure(APP, { host: 'nas.example', port: 443 }))).toMatchObject(MISSING)
    expect(dialed).toEqual([])
  })

  it('connects to an address literal as before: a literal is its own answer', async () => {
    const resolve = resolvesTo(['192.168.1.10'])
    const { instance, dialed } = await granted(resolve)

    await instance.connectSecure(APP, { host: '93.184.216.34', port: 443 })

    expect(resolve).not.toHaveBeenCalled()
    expect(dialed).toEqual([{ host: '93.184.216.34', port: 443, computerRoots: true }])
  })
})

describe('what the check does not change', () => {
  it('leaves the broker\'s own net, which a site\'s sockets use, with the name match alone (A245)', async () => {
    const { broker, dialed } = await granted(resolvesTo(['192.168.1.10']))

    await broker.net.connectSecure(APP, { host: 'rpc.example', port: 443 })

    expect(dialed).toEqual([{ host: 'rpc.example', port: 443, addresses: ['192.168.1.10'] }])
  })

  it('leaves an instance without the option with the name match alone', async () => {
    const { broker, dialed } = await granted(resolvesTo(['192.168.1.10']))

    await broker.netOn({ loopbackGate: () => true }).connectSecure(APP, { host: 'rpc.example', port: 443 })

    expect(dialed).toHaveLength(1)
  })

  it('hands a name to the route unresolved when the instance has one, as a routed host does: the route\'s far end resolves it', async () => {
    const resolve = resolvesTo(['192.168.1.10'])
    const route = recordedRoute()
    const { broker, dialed } = await granted(resolve)

    await rejection(broker.netOn({ checkResolvedAnswers: true, routeFor: () => route.route }).connectSecure(APP, { host: 'rpc.example', port: 443 }))

    expect(route.connects).toEqual([{ host: 'rpc.example', port: 443 }])
    expect(resolve).not.toHaveBeenCalled()
    expect(dialed).toEqual([])
  })
})

describe('a refusal told to the host that asked', () => {
  it('names the broker\'s own reason for the dial it refused, and the app is told what it is told of a name that does not exist', async () => {
    const refused: string[] = []
    const { broker, dialed } = await granted(resolvesTo(['192.168.1.20']))
    const instance = broker.netOn({ checkResolvedAnswers: true, answerRefused: (reason) => { refused.push(reason) } })

    const error = await rejection(instance.connectSecure(APP, { host: 'rpc.example', port: 443 }))

    expect(error).toMatchObject({ ...MISSING, message: 'could not resolve rpc.example' })
    expect(refused).toEqual(['no-pattern-match'])
    expect(dialed).toEqual([])
  })

  it('says nothing for a dial that is allowed, and nothing when a name is refused for a reason that is not its answers\'', async () => {
    const refused: string[] = []
    const { broker } = await granted(resolvesTo(['93.184.216.34']))
    const instance = broker.netOn({ checkResolvedAnswers: true, answerRefused: (reason) => { refused.push(reason) } })

    await instance.connectSecure(APP, { host: 'rpc.example', port: 443 })
    await rejection(instance.connectSecure(APP, { host: 'other.example', port: 80 }))

    expect(refused).toEqual([])
  })
})

describe('a proxy on this computer that answers every name with an address of 198.18.0.0/15', () => {
  it('is dialled under the name, as the answers of any public name are, when the handshake binds the name', async () => {
    const { instance, dialed } = await granted(resolvesTo(['198.18.0.5']))

    await instance.connectSecure(APP, { host: 'rpc.example', port: 443 })

    expect(dialed).toEqual([{ host: 'rpc.example', port: 443, addresses: ['198.18.0.5'] }])
  })

  it('is refused for the address itself: a literal is its own answer and the range is no place a grant reaches', async () => {
    const { instance, dialed } = await granted(resolvesTo(['93.184.216.34']))

    expect((await rejection(instance.connectSecure(APP, { host: '198.18.0.5', port: 443 }))).code).toBe('denied')
    expect(dialed).toEqual([])
  })

  it('is refused for a handshake that does not bind the name: nothing but the address check says where it goes', async () => {
    const { instance, dialed } = await granted(resolvesTo(['198.18.0.5']))

    expect(await rejection(instance.connectSecure(APP, { host: 'rpc.example', port: 443, rejectUnauthorized: false }))).toMatchObject(MISSING)
    expect(dialed).toEqual([])
  })

  it('is refused for a site\'s own tcp connection, whose check this does not change', async () => {
    const dialedTcp: unknown[] = []
    const broker = createBroker(baseDeps({ resolve: async () => ['198.18.0.5'], dial: async (target) => { dialedTcp.push(target); return okSocketFor() } }))
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:443'] } } }))
    await broker.grant(APP, 'tcp.connect', ['*:443'])

    expect(await rejection(broker.net.connect(APP, { host: 'rpc.example', port: 443 }))).toMatchObject(MISSING)
    expect(dialedTcp).toEqual([])
  })

  it('does not change the other ranges the check refuses', async () => {
    const { instance, dialed } = await granted(resolvesTo(['198.18.0.5', '100.64.0.9']))

    expect(await rejection(instance.connectSecure(APP, { host: 'rpc.example', port: 443 }))).toMatchObject(MISSING)
    expect(dialed).toEqual([])
  })

  it('is refused when the answer is one this computer holds, and dialled when another address of the range answers: a tunnel interface is no proxy\'s stand-in for the name', async () => {
    const own = await granted(resolvesTo([TUNNEL]))
    expect(await rejection(own.instance.connectSecure(APP, { host: 'rpc.example', port: 443 }))).toMatchObject(MISSING)
    expect(own.dialed).toEqual([])

    const other = await granted(resolvesTo(['198.18.3.7']))
    await other.instance.connectSecure(APP, { host: 'rpc.example', port: 443 })
    expect(other.dialed).toEqual([{ host: 'rpc.example', port: 443, addresses: ['198.18.3.7'] }])
  })

  it('tells the owner of the net that the refusal was for this computer\'s own address', async () => {
    const refused: string[] = []
    const { broker, dialed } = await granted(resolvesTo([TUNNEL]))
    const instance = broker.netOn({ checkResolvedAnswers: true, ownAddress: (address) => address === TUNNEL, answerRefused: (reason) => { refused.push(reason) } })

    await rejection(instance.connectSecure(APP, { host: 'rpc.example', port: 443 }))

    expect(refused).toEqual(['own-address'])
    expect(dialed).toEqual([])
  })

  it('closes a connection the grant replacement no longer covers because this computer came to hold its address: a regrant asks which addresses are this computer\'s as the dial did', async () => {
    const destroy = vi.fn()
    const held = new Set<string>()
    const { broker } = await granted(resolvesTo(['198.18.3.7']), { dialSecure: async () => okSecureSocket({ remoteAddress: '198.18.3.7', destroy }) })
    const instance = broker.netOn({ checkResolvedAnswers: true, ownAddress: (address) => held.has(address) })
    await instance.connectSecure(APP, { host: 'rpc.example', port: 443 })

    await broker.grant(APP, 'https.connect', GRANTED)
    expect(destroy).not.toHaveBeenCalled()

    held.add('198.18.3.7')
    await broker.grant(APP, 'https.connect', GRANTED)
    expect(destroy).toHaveBeenCalled()
  })

  it('is refused whatever it answers when the net cannot say which addresses are this computer\'s', async () => {
    const { broker, dialed } = await granted(resolvesTo(['198.18.3.7']))
    const instance = broker.netOn({ checkResolvedAnswers: true })

    expect(await rejection(instance.connectSecure(APP, { host: 'rpc.example', port: 443 }))).toMatchObject(MISSING)
    expect(dialed).toEqual([])
  })
})
