// No line of a private session's log names the site that offered an integration: the lifetime manager's lines and the host process's reason for a host that did not open are written
// with the kind and the hash of the run (`host-label.ts`), whoever built their words, and any other session's lines stay as they were.
import { describe, expect, it } from 'vitest'
import { integrationPrincipal, testPrincipal } from '../../../broker/policy/principal.js'
import { createStrikes } from '../../../integrations/strikes.js'
import { codeHostsIn, hideSite, hostLabel, hostLabelsIn, labelledSink } from '../host-label.js'
import { createHostProcess } from '../host-process.js'
import { createLifetimeManager } from '../lifetime-manager.js'
import { fakePort } from './host-fakes.js'

const ORIGIN = 'https://private-site.example'
const principal = integrationPrincipal(ORIGIN, 'node') ?? ''
const label = hostLabel(principal, true)

describe('a standard code inside a line of text', () => {
  it('has the host that defines it written as a mask in a private session, with the code and the sentence left as they were', () => {
    expect(codeHostsIn('the group of LIST_0_1@bisq.eth. And ETH_NET_0_1_READONLY@node.bisq.eth (2), ETH_0_1 alone', true)).toBe('the group of LIST_0_1@••••. And ETH_NET_0_1_READONLY@•••• (2), ETH_0_1 alone')
  })

  it('is left as it is in any other session, and when it has no host, and a second pass changes nothing', () => {
    expect(codeHostsIn('LIST_0_1@bisq.eth', false)).toBe('LIST_0_1@bisq.eth')
    expect(codeHostsIn('ETH_0_1 and someone@mail.example', true)).toBe('ETH_0_1 and someone@mail.example')
    expect(codeHostsIn(codeHostsIn('LIST_0_1@bisq.eth', true), true)).toBe('LIST_0_1@••••')
  })
})

describe('a principal inside a line of text', () => {
  it('is written as its label in a private session, with the sentence it ends left as it was', () => {
    expect(hostLabelsIn(`the host of ${principal}. Then ${principal} again`, true)).toBe(`the host of ${label}. Then ${label} again`)
    expect(hostLabelsIn(`no principal in this one`, true)).toBe('no principal in this one')
  })

  it('is left as it is in any other session', () => {
    expect(hostLabelsIn(`the host of ${principal}`, false)).toBe(`the host of ${principal}`)
  })

  it('goes with every address of the site, so the engine\'s words about what it was asked to load name none', () => {
    const said = `ERR_CONNECTION_REFUSED (-102) loading '${ORIGIN}/host.html' for ${principal}`
    const hidden = hideSite(said, principal, ORIGIN, true)
    expect(hidden).toBe(`ERR_CONNECTION_REFUSED (-102) loading '${label}' for ${label}`)
    expect(hideSite(said, principal, ORIGIN, false)).toBe(said)
  })
})

describe('a principal whose id ends in a full stop, a hyphen or an underscore', () => {
  it.each(['node-', 'node.', 'node_'])('is labelled in a line of text as the pool labels it, whatever the id %s ends in', (id) => {
    const ending = integrationPrincipal(ORIGIN, id) ?? ''
    expect(ending).not.toBe('')
    const said = hostLabelsIn(`the host of ${ending} stopped`, true)
    expect(said).toBe(`the host of ${hostLabel(ending, true)}${id.slice(-1)} stopped`)
    expect(said).not.toContain(ORIGIN)
    expect(hostLabelsIn(`${ending}: stopped`, true).startsWith(hostLabel(ending, true))).toBe(true)
  })

  it('reads as the host the id without its ending names, as a sentence that follows a principal cannot be told from the id', () => {
    expect(hostLabel(integrationPrincipal(ORIGIN, 'node-') ?? '', true)).toBe(hostLabel(principal, true))
    expect(hostLabel(integrationPrincipal(ORIGIN, 'other') ?? '', true)).not.toBe(label)
  })
})

describe('a sink that many parts say their lines through', () => {
  it('writes every line with the principals in it as their labels in a private session, and keeps what else the sink is given', () => {
    const lines: Array<[string, ...unknown[]]> = []
    const sink = labelledSink((message: string, level?: 'log') => { lines.push([message, level]) }, true)
    sink(`[integration-host] ${principal} failed`)
    sink(`[integration-host] ${principal} refused`, 'log')
    expect(lines).toEqual([[`[integration-host] ${label} failed`, undefined], [`[integration-host] ${label} refused`, 'log']])
  })

  it('is the sink itself in any other session', () => {
    const write = (): void => {}
    expect(labelledSink(write, false)).toBe(write)
  })
})

describe('the lifetime manager in a private session', () => {
  const run = (privateSession: boolean) => {
    const logs: string[] = []
    const timers: Array<() => void> = []
    const manager = createLifetimeManager({
      pool: { acquire: async () => { throw new Error(`the pool broke for ${principal}`) }, sleep: async () => { throw new Error(`the host of ${principal} did not exit`) } },
      specOf: () => ({ principal, origin: ORIGIN, declarationId: 'node', kind: 'installed', allowedInPrivate: true, background: true, egress: false, tunnel: false, entryUrl: `${ORIGIN}/node.html`, source: { storage: undefined as never, bundleHash: 'h' } }),
      installed: () => [principal],
      strikes: createStrikes({ now: () => 1000 }),
      setTimer: (callback) => { timers.push(callback); return () => {} },
      privateSession,
      log: (message) => { logs.push(message) }
    })
    return { manager, logs }
  }

  it('writes no line that names the site, whichever part of the manager says it', async () => {
    const { manager, logs } = run(true)
    await manager.launch()
    manager.noteLack(principal, 'ETH_0_1', ['getBalance'])
    manager.strike(principal, 'malformed', `it answered for ${principal} badly`)
    manager.report(principal, 'NOT AN ID', 'words')
    for (let ended = 0; ended < 3; ended += 1) manager.backgroundEnded(principal, `stopped under ${principal}`)
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(logs.length).toBeGreaterThanOrEqual(5)
    for (const line of logs) {
      expect(line).not.toContain('private-site.example')
      expect(line).not.toContain(ORIGIN)
    }
    expect(logs.join('\n')).toContain(label)
  })

  it('writes the principal as it is in a session that is not private', async () => {
    const { manager, logs } = run(false)
    await manager.launch()
    manager.strike(principal, 'malformed', 'it answered badly')
    expect(logs.every((line) => line.includes(principal))).toBe(true)
    expect(logs).toHaveLength(2)
  })
})

describe('a host that could not be opened in a private session', () => {
  const failing = (privateSession: boolean) => {
    const logs: string[] = []
    const adapter = createHostProcess({
      open: async () => { throw new Error(`ERR_CONNECTION_REFUSED (-102) loading '${ORIGIN}/host.html'`) },
      channel: () => ({ port1: fakePort(), port2: 'port2' }),
      hide: (text) => hideSite(text, principal, ORIGIN, privateSession),
      log: (message) => { logs.push(message) }
    })
    return { adapter, logs }
  }

  it('says why with no address of the site, in the log and to the one who asked', async () => {
    const { adapter, logs } = failing(true)
    const opened = await adapter.opened
    expect(opened).toEqual({ ok: false, reason: `ERR_CONNECTION_REFUSED (-102) loading '${label}'` })
    expect(logs).toEqual([`[integration-host] a host could not be opened: ERR_CONNECTION_REFUSED (-102) loading '${label}'`])
  })

  it('says it with the address in any other session, where the log is the person\'s own', async () => {
    const { adapter, logs } = failing(false)
    expect(await adapter.opened).toEqual({ ok: false, reason: `ERR_CONNECTION_REFUSED (-102) loading '${ORIGIN}/host.html'` })
    expect(logs[0]).toContain(ORIGIN)
  })
})

describe('the principal of the host that tests an update', () => {
  const test = testPrincipal(ORIGIN, 'node') ?? ''

  it('is labelled in a line of text as the pool labels it, as a host of its own that no installed integration\'s label is, and its site is named nowhere', () => {
    expect(test).not.toBe('')
    const said = hostLabelsIn(`the check of ${test}, then ${test}: stopped`, true)
    expect(said).toBe(`the check of ${hostLabel(test, true)}, then ${hostLabel(test, true)}: stopped`)
    expect(hostLabel(test, true)).not.toBe(label)
    expect(hostLabel(test, true)).toMatch(/^install check [0-9a-f]{8}$/)
    expect(said).not.toContain(ORIGIN)
    expect(said).not.toContain('node')
    expect(hostLabelsIn(`${test} and ${principal}`, true)).toBe(`${hostLabel(test, true)} and ${label}`)
  })

  it('is left as it is in any other session', () => {
    expect(hostLabelsIn(`the check of ${test}`, false)).toBe(`the check of ${test}`)
  })
})

describe('the lifetime manager in a private session, for the host that tests an update', () => {
  it('writes its lines about the host as the install check, never as a principal, and names no site', () => {
    const test = testPrincipal(ORIGIN, 'node') ?? ''
    const logs: string[] = []
    const manager = createLifetimeManager({ pool: { acquire: async () => { throw new Error('none') }, sleep: async () => {} }, specOf: () => null, installed: () => [], strikes: createStrikes({ now: () => 1000 }), setTimer: () => () => {}, privateSession: true, log: (message) => { logs.push(message) } })
    manager.noteLack(test, 'ETH_0_1', ['getBalance'])
    manager.strike(test, 'malformed', `it answered for ${test} badly`)
    expect(logs).toHaveLength(2)
    for (const line of logs) {
      expect(line).toContain(hostLabel(test, true))
      expect(line).not.toContain(ORIGIN)
      expect(line).not.toMatch(/\bprincipal [0-9a-f]{8}\b/)
    }
  })
})
