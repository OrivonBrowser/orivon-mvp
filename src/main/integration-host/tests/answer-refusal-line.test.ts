import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../../../broker/handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okSecureSocket } from '../../../broker/tests/index.test-helpers.js'
import { createBroker } from '../../../broker/index.js'
import { createAnswerRefusalLine } from '../answer-refusal-line.js'

// A host instance's name-bound dial that the broker refuses for what the name answered leaves one line in the report for the host, which says why and names no host, address or origin.
const GRANTED = ['*:443']

async function instanceOver (answers: readonly string[], log: (message: string) => void) {
  const broker = createBroker(baseDeps({ dialSecure: async () => okSecureSocket(), resolve: async () => answers }))
  broker.registerApp(APP, manifestWith({ net: { https: { connect: GRANTED } } }))
  await broker.grant(APP, 'https.connect', GRANTED)
  return broker.netOn({ checkResolvedAnswers: true, answerRefused: createAnswerRefusalLine(log) })
}

describe('the line a refused answer leaves in the report', () => {
  it('is one line for a host however many dials are refused, and names no name, address or origin', async () => {
    const lines: string[] = []
    const net = await instanceOver(['192.168.1.20'], (message) => { lines.push(message) })

    for (const host of ['rpc.example', 'other.example', 'third.example']) await rejection(net.connectSecure(APP, { host, port: 443 }))

    expect(lines).toHaveLength(1)
    const [line] = lines
    expect(line).toContain('answer')
    for (const secret of ['rpc.example', 'other.example', 'third.example', '192.168.1.20', '192.168', APP]) expect(line).not.toContain(secret)
  })

  it('says nothing for a host whose dials are allowed', async () => {
    const lines: string[] = []
    const net = await instanceOver(['93.184.216.34'], (message) => { lines.push(message) })

    await net.connectSecure(APP, { host: 'rpc.example', port: 443 })

    expect(lines).toEqual([])
  })

  it('is said again for another host, which has a writer of its own', () => {
    const lines: string[] = []
    const one = createAnswerRefusalLine((message) => { lines.push(message) })
    const other = createAnswerRefusalLine((message) => { lines.push(message) })
    one('no-pattern-match')
    one('empty-resolution')
    other('no-pattern-match')
    expect(lines).toHaveLength(2)
  })

  it('says an own address of a fake-IP proxy in a line of its own, after any other refusal, once for each host', () => {
    const lines: string[] = []
    const say = createAnswerRefusalLine((message) => { lines.push(message) })
    say('no-pattern-match')
    say('own-address')
    say('own-address')
    say('empty-resolution')
    expect(lines).toHaveLength(2)
    expect(lines[0]).not.toContain('fake-IP proxy')
    expect(lines[1]).toContain('fake-IP proxy')
    const other: string[] = []
    createAnswerRefusalLine((message) => { other.push(message) })('own-address')
    expect(other).toHaveLength(1)
  })

  it('leaves the line of an own address after a private answer was refused, through the broker, and names no address in it', async () => {
    const lines: string[] = []
    const answers = ['192.168.1.20']
    const broker = createBroker(baseDeps({ dialSecure: async () => okSecureSocket(), resolve: async () => answers }))
    broker.registerApp(APP, manifestWith({ net: { https: { connect: GRANTED } } }))
    await broker.grant(APP, 'https.connect', GRANTED)
    const net = broker.netOn({ checkResolvedAnswers: true, ownAddress: (address) => address === '198.18.0.1', answerRefused: createAnswerRefusalLine((message) => { lines.push(message) }) })
    await rejection(net.connectSecure(APP, { host: 'rpc.example', port: 443 }))
    answers.splice(0, 1, '198.18.0.1')
    await rejection(net.connectSecure(APP, { host: 'rpc.example', port: 443 }))
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain('fake-IP proxy')
    for (const secret of ['rpc.example', '198.18.0.1', '192.168.1.20', APP]) for (const line of lines) expect(line).not.toContain(secret)
  })

  it('leaves the line of an own address when a grant replacement closes a connection because this computer came to hold its address, once for the host however many are closed, and names no address in it', async () => {
    const lines: string[] = []
    const held = new Set<string>()
    const destroy = vi.fn()
    const broker = createBroker(baseDeps({ dialSecure: async () => okSecureSocket({ remoteAddress: '198.18.3.7', destroy }), resolve: async () => ['198.18.3.7'] }))
    broker.registerApp(APP, manifestWith({ net: { https: { connect: GRANTED } } }))
    await broker.grant(APP, 'https.connect', GRANTED)
    const net = broker.netOn({ checkResolvedAnswers: true, ownAddress: (address) => held.has(address), answerRefused: createAnswerRefusalLine((message) => { lines.push(message) }) })
    await net.connectSecure(APP, { host: 'rpc.example', port: 443 })
    await net.connectSecure(APP, { host: 'other.example', port: 443 })

    await broker.grant(APP, 'https.connect', GRANTED)
    expect(destroy).not.toHaveBeenCalled()
    expect(lines).toEqual([])

    held.add('198.18.3.7')
    await broker.grant(APP, 'https.connect', GRANTED)
    expect(destroy).toHaveBeenCalledTimes(2)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('fake-IP proxy')
    expect(lines[0]).toContain('closed')
    for (const secret of ['rpc.example', 'other.example', '198.18.3.7', '198.18', APP]) expect(lines[0]).not.toContain(secret)
    await broker.grant(APP, 'https.connect', GRANTED)
    expect(lines).toHaveLength(1)
  })

  it('leaves no line when a grant replacement closes a connection for any other reason: only an own address is said here', async () => {
    const lines: string[] = []
    const broker = createBroker(baseDeps({ dialSecure: async () => okSecureSocket({ remoteAddress: '198.18.3.7' }), resolve: async () => ['198.18.3.7'] }))
    broker.registerApp(APP, manifestWith({ net: { https: { connect: GRANTED } } }))
    await broker.grant(APP, 'https.connect', GRANTED)
    const net = broker.netOn({ checkResolvedAnswers: true, ownAddress: () => false, answerRefused: createAnswerRefusalLine((message) => { lines.push(message) }) })
    await net.connectSecure(APP, { host: 'rpc.example', port: 443 })
    await broker.grant(APP, 'https.connect', ['other.example:443'])
    expect(lines).toEqual([])
  })

  it('says of a refused address that it may be the one the host asked for, and not only one a name answered: a literal address is checked on a route too', () => {
    const lines: string[] = []
    createAnswerRefusalLine((message) => { lines.push(message) })('no-pattern-match')
    expect(lines[0]).toContain('asked for')
    expect(lines[0]).toContain('answered')
  })

  it('says of an own address of a fake-IP proxy that this computer holds it', () => {
    const lines: string[] = []
    createAnswerRefusalLine((message) => { lines.push(message) })('own-address')
    expect(lines[0]).toContain('this computer itself holds')
  })

  it('words every reason the broker gives, each without a host or an address', () => {
    for (const reason of ['not-declared', 'too-many-patterns', 'bad-port', 'bad-host', 'non-canonical-host', 'no-pattern-possible', 'empty-resolution', 'too-many-answers', 'bad-answer', 'no-pattern-match', 'reserved-port', 'own-address'] as const) {
      const lines: string[] = []
      createAnswerRefusalLine((message) => { lines.push(message) })(reason)
      expect(lines).toHaveLength(1)
      expect(lines[0]).not.toContain('undefined')
    }
  })
})
