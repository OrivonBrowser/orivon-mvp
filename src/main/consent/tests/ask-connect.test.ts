import { describe, expect, it, vi } from 'vitest'
import type { Grant, Manifest, Pattern } from '../../../contracts/index.js'
import { MAX_ASKED_CONNECT_PATTERNS } from '../../../broker/policy/ask-connect.js'
import { MAX_QUESTIONS, createConnectAsker } from '../ask-connect.js'
import type { ConnectAskBroker, ConnectConsent } from '../ask-connect.js'
import type { ConsentAnswer } from '../request-grant.js'

// The order of things when an integration's page names an address it holds nothing for: nothing is asked of an integration that does not
// declare askConnect, one question at a time, and a yes adds exactly the asked pattern to what is held.

const PRINCIPAL = 'integration:https://offer.example#node'
const DECLARED = ['*:*', 'localhost:1633']

function manifestOf (tcp: { connect?: readonly string[], askConnect?: true }): Manifest {
  return { orivonApiVersion: 0, id: 'fixture', name: 'Fixture', version: '1.0.0', entry: '', capabilities: { net: { tcp } } }
}

function rig (options: { manifest?: Manifest | 'none', held?: readonly Pattern[] | undefined, answers?: ConsentAnswer[] } = {}) {
  const state = { held: 'held' in options ? options.held : DECLARED, manifest: options.manifest ?? manifestOf({ connect: DECLARED, askConnect: true }) }
  const answers = [...(options.answers ?? [true])]
  const granted: Array<{ readonly capability: string, readonly patterns: readonly Pattern[] }> = []
  const reads = { manifests: 0 }
  const broker: ConnectAskBroker = {
    app: {
      manifest: async () => { reads.manifests += 1; if (state.manifest === 'none') throw new Error('no manifest'); return state.manifest },
      grants: async () => state.held === undefined ? [] : [{ id: 'g1', origin: PRINCIPAL, capability: 'tcp.connect', patterns: state.held, grantedAt: 1 } as Grant]
    },
    grant: async (_principal, capability, patterns) => {
      granted.push({ capability, patterns })
      state.held = patterns
      return { id: 'g2', origin: PRINCIPAL, capability, patterns, grantedAt: 2 } as Grant
    }
  }
  const consent = vi.fn<ConnectConsent>(async () => answers.shift() ?? false)
  const asker = createConnectAsker({ broker, consent })
  return { asker, broker, consent, granted, state, reads }
}

describe('an address the integration holds nothing for', () => {
  it('is asked about once and, on a yes, added to what it holds as that one pattern', async () => {
    const { asker, consent, granted, state } = rig()
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(true)

    expect(consent).toHaveBeenCalledTimes(1)
    expect(consent).toHaveBeenCalledWith(PRINCIPAL, '192.168.1.5:1633', expect.any(AbortSignal))
    expect(granted).toEqual([{ capability: 'tcp.connect', patterns: [...DECLARED, '192.168.1.5:1633'] }])
    expect(state.held).toEqual([...DECLARED, '192.168.1.5:1633'])
  })

  it('is asked about no more once held: the second connect finds it covered', async () => {
    const { asker, consent } = rig()
    await asker(PRINCIPAL, '192.168.1.5', 1633)
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(false)
    expect(consent).toHaveBeenCalledTimes(1)
  })

  it('is refused on a no, which is remembered: the same address is not asked again, another is', async () => {
    const { asker, consent, granted } = rig({ answers: ['denied', true] })
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(false)
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(false)
    expect(consent).toHaveBeenCalledTimes(1)
    expect(granted).toEqual([])

    expect(await asker(PRINCIPAL, '192.168.1.6', 1633)).toBe(true)
    expect(consent).toHaveBeenCalledTimes(2)
  })

  it('is refused with nothing remembered when no answer was given (Escape, a closed tab): it may be asked again', async () => {
    const { asker, consent, granted } = rig({ answers: [false, true] })
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(false)
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(true)
    expect(consent).toHaveBeenCalledTimes(2)
    expect(granted).toHaveLength(1)
  })

  it('shares one question between connects that name the same address at once', async () => {
    let answer: (said: ConsentAnswer) => void = () => {}
    const { asker, consent } = rig()
    consent.mockImplementationOnce(async () => await new Promise<ConsentAnswer>((resolve) => { answer = resolve }))
    const first = asker(PRINCIPAL, '192.168.1.5', 1633)
    const second = asker(PRINCIPAL, '192.168.1.5', 1633)
    await new Promise((resolve) => setTimeout(resolve, 10))
    answer(true)
    expect(await Promise.all([first, second])).toEqual([true, true])
    expect(consent).toHaveBeenCalledTimes(1)
  })

  it('puts one question at a time for an integration, the second after the first is answered', async () => {
    const order: string[] = []
    let answer: (said: ConsentAnswer) => void = () => {}
    const { asker, consent } = rig({ answers: [true] })
    consent.mockImplementationOnce(async (_principal, pattern) => { order.push(`ask ${pattern}`); return await new Promise<ConsentAnswer>((resolve) => { answer = resolve }) })
    consent.mockImplementationOnce(async (_principal, pattern) => { order.push(`ask ${pattern}`); return true })
    const first = asker(PRINCIPAL, '192.168.1.5', 1633)
    const second = asker(PRINCIPAL, '192.168.1.6', 1633)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(order).toEqual(['ask 192.168.1.5:1633'])
    answer(true)
    expect(await Promise.all([first, second])).toEqual([true, true])
    expect(order).toEqual(['ask 192.168.1.5:1633', 'ask 192.168.1.6:1633'])
  })
})

describe('nothing is asked', () => {
  it('of an integration whose declaration does not ask at use', async () => {
    const { asker, consent } = rig({ manifest: manifestOf({ connect: DECLARED }) })
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(false)
    expect(consent).not.toHaveBeenCalled()
  })

  it('of a principal the broker holds no manifest for', async () => {
    const { asker, consent } = rig({ manifest: 'none' })
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(false)
    expect(consent).not.toHaveBeenCalled()
  })

  it('of an integration whose tcp.connect the person switched off: no grant is not asked back on', async () => {
    const { asker, consent, granted } = rig({ held: undefined })
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(false)
    expect(consent).not.toHaveBeenCalled()
    expect(granted).toEqual([])
  })

  it('for an address a held pattern already covers, a reserved port or a malformed host', async () => {
    const { asker, consent } = rig()
    expect(await asker(PRINCIPAL, '8.8.8.8', 4001)).toBe(false)
    expect(await asker(PRINCIPAL, 'localhost', 1633)).toBe(false)
    expect(await asker(PRINCIPAL, '192.168.1.5', 25)).toBe(false)
    expect(await asker(PRINCIPAL, '0177.0.0.1', 1633)).toBe(false)
    expect(await asker(PRINCIPAL, '', 1633)).toBe(false)
    expect(consent).not.toHaveBeenCalled()
  })

  it('once it holds the most addresses added at use', async () => {
    const held = [...DECLARED, ...Array.from({ length: MAX_ASKED_CONNECT_PATTERNS }, (_, index) => `192.168.1.${String(index + 1)}:1633`)]
    const { asker, consent } = rig({ held })
    expect(await asker(PRINCIPAL, '192.168.2.1', 1633)).toBe(false)
    expect(consent).not.toHaveBeenCalled()
  })

  it('once it has put the most questions of a run, answered or not', async () => {
    const { asker, consent } = rig({ answers: Array.from({ length: MAX_QUESTIONS + 1 }, () => false) })
    for (let index = 1; index <= MAX_QUESTIONS; index += 1) expect(await asker(PRINCIPAL, `192.168.1.${String(index)}`, 1633)).toBe(false)
    expect(consent).toHaveBeenCalledTimes(MAX_QUESTIONS)
    expect(await asker(PRINCIPAL, '192.168.1.99', 1633)).toBe(false)
    expect(consent).toHaveBeenCalledTimes(MAX_QUESTIONS)
  })
})

describe('what the person saw is what is granted', () => {
  it('writes nothing when the declaration stopped asking while the question was open', async () => {
    const { asker, consent, granted, state } = rig()
    consent.mockImplementationOnce(async () => { state.manifest = manifestOf({ connect: DECLARED }); return true })
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(false)
    expect(granted).toEqual([])
  })

  it('writes nothing when the person switched the kind off while the question was open', async () => {
    const { asker, consent, granted, state } = rig()
    consent.mockImplementationOnce(async () => { state.held = undefined; return true })
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(false)
    expect(granted).toEqual([])
  })

  it('adds the pattern to what is held when the answer comes, never to what was held when the question was asked', async () => {
    const { asker, consent, granted, state } = rig()
    consent.mockImplementationOnce(async () => { state.held = [...DECLARED, '10.0.0.7:9000']; return true })
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(true)
    expect(granted).toEqual([{ capability: 'tcp.connect', patterns: [...DECLARED, '10.0.0.7:9000', '192.168.1.5:1633'] }])
  })

  it('answers false and logs when the question fails, never rejecting', async () => {
    const { asker, consent } = rig()
    consent.mockImplementationOnce(async () => { throw new Error('the panel failed') })
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633)).toBe(false)
  })

  it('answers false for a question withdrawn before its turn', async () => {
    const { asker, consent } = rig()
    const gone = AbortSignal.abort()
    expect(await asker(PRINCIPAL, '192.168.1.5', 1633, gone)).toBe(false)
    expect(consent).not.toHaveBeenCalled()
  })
})

describe('the asker of one host', () => {
  it('reads the manifest once for all its connects, whether or not the declaration asks', async () => {
    const quiet = rig({ manifest: manifestOf({ connect: DECLARED }) })
    const quietHost = quiet.asker.forHost(PRINCIPAL)
    for (let index = 0; index < 5; index += 1) expect(await quietHost('192.168.1.5', 1633)).toBe(false)
    expect(quiet.reads.manifests).toBe(1)
    expect(quiet.consent).not.toHaveBeenCalled()

    const asking = rig({ answers: [false] })
    const askingHost = asking.asker.forHost(PRINCIPAL)
    await Promise.all(Array.from({ length: 5 }, async () => await askingHost('8.8.8.8', 4001)))
    expect(asking.reads.manifests).toBe(1)
  })

  it('reads what the integration holds at each connect, so an address a yes added is covered at the next', async () => {
    const { asker, consent, reads } = rig()
    const host = asker.forHost(PRINCIPAL)
    expect(await host('192.168.1.5', 1633)).toBe(true)
    expect(await host('192.168.1.5', 1633)).toBe(false)
    expect(consent).toHaveBeenCalledTimes(1)
    // The first connect read the manifest for its decision and the question read it again, before and after it: the host's own decision is made once.
    expect(reads.manifests).toBe(3)
  })

  it('reads a manifest that could not be read again at the next connect', async () => {
    const { asker, consent, state, reads } = rig({ manifest: 'none' })
    const host = asker.forHost(PRINCIPAL)
    expect(await host('192.168.1.5', 1633)).toBe(false)
    state.manifest = manifestOf({ connect: DECLARED, askConnect: true })
    expect(await host('192.168.1.5', 1633)).toBe(true)
    expect(consent).toHaveBeenCalledTimes(1)
    expect(reads.manifests).toBe(4)
  })

  it('answers as the shared asker does for what a host of another integration holds', async () => {
    const { asker } = rig({ held: undefined })
    expect(await asker.forHost(PRINCIPAL)('192.168.1.5', 1633)).toBe(false)
  })
})

describe('one question two connections wait on', () => {
  function open () {
    let withdrawn: AbortSignal | undefined
    let press: (answer: boolean) => void = () => {}
    const consent = vi.fn(async (_principal: unknown, _pattern: unknown, abandoned?: AbortSignal) => await new Promise<boolean>((resolve) => {
      withdrawn = abandoned
      press = resolve
      abandoned?.addEventListener('abort', () => { resolve(false) })
    }))
    return { consent, press: (answer: boolean) => { press(answer) }, withdrawn: () => withdrawn?.aborted }
  }

  it('stays for the one still waiting when the other gives up', async () => {
    const made = open()
    const asker = createConnectAsker({ broker: rig().broker, consent: made.consent })
    const first = new AbortController()
    const one = asker(PRINCIPAL, '192.168.1.5', 1633, first.signal)
    const two = asker(PRINCIPAL, '192.168.1.5', 1633, new AbortController().signal)
    await vi.waitFor(() => { expect(made.consent).toHaveBeenCalledTimes(1) })
    first.abort()
    expect(await one).toBe(false)
    expect(made.withdrawn()).toBe(false)
    made.press(true)
    expect(await two).toBe(true)
  })

  it('is withdrawn once every one of them has given up', async () => {
    const made = open()
    const asker = createConnectAsker({ broker: rig().broker, consent: made.consent })
    const stops = [new AbortController(), new AbortController()]
    const asked = stops.map((stop) => asker(PRINCIPAL, '192.168.1.5', 1633, stop.signal))
    await vi.waitFor(() => { expect(made.consent).toHaveBeenCalledTimes(1) })
    for (const stop of stops) stop.abort()
    expect(await Promise.all(asked)).toEqual([false, false])
    expect(made.withdrawn()).toBe(true)
  })
})
