import type { Session } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { ProtocolAddresses } from '../../../protocols/address.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../../protocols/installed-names.js'
import { NameRouter } from '../../../protocols/name-router.js'
import type { NameGroup } from '../../../protocols/name-router.js'
import { ACCEPT, CHROMIUM_VERDICT, REJECT } from '../certificate-check.js'
import { createVerdictMemory } from '../remembered-verdict.js'
import type { CertificateNames, SessionHookInputs } from '../session-hooks.js'

vi.mock('electron', () => ({ webContents: {} }))
vi.useFakeTimers()

const { installCertificateCheck } = await import('../session-hooks.js')

const RUN = 'sha256/run='
const SYSTEM = 'sha256/system='

type Verdict = (host: string, presented: string) => number
type AskRoute = ReturnType<SessionHookInputs['askRouteOf']>

/** The group of a namespace whose integration the person put above Chromium. */
const integrationGroup = (key: string): NameGroup => ({ key, rows: [{ kind: 'integration', id: `resolver${key}`, state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] })

/** The group of a namespace Chromium answers first. */
const engineGroup = (key: string): NameGroup => ({ key, rows: [{ kind: 'engine', id: 'builtin:engine', state: 'on' }, { kind: 'integration', id: `resolver${key}`, state: 'on' }] })

/** The verify proc `installCertificateCheck` gives a session, asked for the verdict on a host and the fingerprint it presents. */
function verdictsOf (names: CertificateNames, options: { readonly verifierKnown?: boolean, readonly refusals?: string[], readonly asks?: () => AskRoute } = {}): Verdict {
  const { verifierKnown = true, refusals = [], asks = () => ({ route: undefined }) } = options
  let proc: ((request: unknown, callback: (verdict: number) => void) => void) | undefined
  const target = { setCertificateVerifyProc: (given: typeof proc) => { proc = given } } as unknown as Session
  const inputs: SessionHookInputs = { fingerprint: () => verifierKnown ? RUN : undefined, hostDown: () => undefined, hostAsleep: () => false, startHost: () => {}, listeningGate: {} as SessionHookInputs['listeningGate'], askRouteOf: () => asks() }
  const noise = vi.spyOn(console, 'error').mockImplementation(() => {})
  installCertificateCheck(target, inputs, names)
  noise.mockRestore()
  return (host, presented) => {
    let verdict: number | undefined
    const quiet = vi.spyOn(console, 'error').mockImplementation((line: unknown) => { refusals.push(String(line)) })
    proc?.({ hostname: host, certificate: { fingerprint: presented }, errorCode: 0 }, (given) => { verdict = given })
    quiet.mockRestore()
    if (verdict === undefined) throw new Error('the verify proc did not answer')
    return verdict
  }
}

/** The names of a browser that launched with `mapped`, and has the resolvers of `claimed` installed (a resolver of each is above Chromium, as `.eth`'s always is). */
function table (mapped: readonly string[], claimed: readonly string[]): CertificateNames & { readonly router: NameRouter, readonly addresses: ProtocolAddresses } {
  const router = new NameRouter()
  const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS, router)
  addresses.mapNamespaces(installedNamesDescriptor(mapped))
  addresses.claimNamespaces(installedNamesDescriptor(claimed))
  router.setGroups(['.eth', ...mapped, ...claimed].map(integrationGroup))
  return { router, addresses }
}

describe('the certificate check of a session', () => {
  it("accepts a mapped host with the run's certificate and refuses any other", () => {
    const verdict = verdictsOf(table(['.fixturens'], ['.fixturens']))
    expect(verdict('site.fixturens', RUN)).toBe(ACCEPT)
    expect(verdict('site.fixturens', SYSTEM)).toBe(REJECT)
    expect(verdict('vitalik.eth', RUN)).toBe(ACCEPT)
    expect(verdict('vitalik.eth', SYSTEM)).toBe(REJECT)
  })

  it("refuses a certificate the system would trust for a host under a pending namespace, and accepts the run's", () => {
    const verdict = verdictsOf(table([], ['.orv']))
    expect(verdict('id.orv', SYSTEM)).toBe(REJECT)
    expect(verdict('id.orv', RUN)).toBe(ACCEPT)
  })

  it('refuses every certificate for a pending host before the verifier has reported its own', () => {
    const verdict = verdictsOf(table([], ['.orv']), { verifierKnown: false })
    expect(verdict('id.orv', RUN)).toBe(REJECT)
    expect(verdict('id.orv', SYSTEM)).toBe(REJECT)
  })

  it("leaves a host under no namespace a resolver is above Chromium for to Chromium, even with the run's certificate", () => {
    const verdict = verdictsOf(table(['.fixturens'], ['.orv']))
    expect(verdict('example.com', SYSTEM)).toBe(CHROMIUM_VERDICT)
    expect(verdict('id.sol', SYSTEM)).toBe(CHROMIUM_VERDICT)
    expect(verdict('id.sol', RUN)).toBe(CHROMIUM_VERDICT)
  })

  it("holds a name written with a trailing dot to the run's certificate, since Chromium does not map it and DNS answers for it", () => {
    const verdict = verdictsOf(table([], ['.orv']))
    expect(verdict('vitalik.eth.', SYSTEM)).toBe(REJECT)
    expect(verdict('vitalik.eth.', RUN)).toBe(ACCEPT)
    expect(verdict('id.orv.', SYSTEM)).toBe(REJECT)
    expect(verdict('example.com.', SYSTEM)).toBe(CHROMIUM_VERDICT)
  })

  it('follows a resolver placed above Chromium after the session was set up, and one taken away', () => {
    const names = table([], [])
    const verdict = verdictsOf(names)
    expect(verdict('id.orv', SYSTEM)).toBe(CHROMIUM_VERDICT)
    names.router.setGroups([integrationGroup('.eth'), integrationGroup('.orv')])
    expect(verdict('id.orv', SYSTEM)).toBe(REJECT)
    names.router.setGroups([integrationGroup('.eth')])
    expect(verdict('id.orv', SYSTEM)).toBe(CHROMIUM_VERDICT)
  })

  it("keeps a name under a namespace the launch maps with the verifier while no group names it, as a resolver taken away leaves it, and gives Chromium the one a group puts on the engine path", () => {
    const names = table(['.fixturens'], [])
    names.router.setGroups([])
    const verdict = verdictsOf(names)
    expect(verdict('site.fixturens', RUN)).toBe(ACCEPT)
    expect(verdict('site.fixturens', SYSTEM)).toBe(REJECT)
    expect(verdict('vitalik.eth', RUN)).toBe(ACCEPT)
    names.router.setGroups([engineGroup('.eth')])
    expect(verdict('vitalik.eth', RUN), 'the person put Chromium above the resolvers of .eth').toBe(CHROMIUM_VERDICT)
    expect(verdict('vitalik.eth', SYSTEM)).toBe(CHROMIUM_VERDICT)
    expect(verdict('site.fixturens', RUN)).toBe(ACCEPT)
  })

  it("holds every host under the shared suffix to the run's certificate", () => {
    const verdict = verdictsOf(table([], []))
    expect(verdict('bafy.ipfs.orivon', SYSTEM)).toBe(REJECT)
    expect(verdict('bafy.ipfs.orivon', RUN)).toBe(ACCEPT)
  })
})

describe('the certificate check of a host a front decided', () => {
  it("leaves the certificate of a host the chain answered with an address to Chromium: the site's own is judged as any site's", () => {
    const names = table([], ['.orv'])
    const verdict = verdictsOf(names)
    names.router.record('shop.orv', 'address', undefined)
    expect(verdict('shop.orv', SYSTEM)).toBe(CHROMIUM_VERDICT)
    expect(verdict('shop.orv', RUN)).toBe(CHROMIUM_VERDICT)
  })

  it("leaves the certificate of a host the front let the engine dial to Chromium", () => {
    const names = table([], ['.orv'])
    const verdict = verdictsOf(names)
    names.router.record('shop.orv', 'engine', undefined)
    expect(verdict('shop.orv', SYSTEM)).toBe(CHROMIUM_VERDICT)
  })

  it("holds a host the front served content for to the run's certificate, and refuses the certificate a site shows for itself", () => {
    const names = table([], ['.orv'])
    const verdict = verdictsOf(names)
    names.router.record('shop.orv', 'content', undefined)
    expect(verdict('shop.orv', RUN)).toBe(ACCEPT)
    expect(verdict('shop.orv', SYSTEM)).toBe(REJECT)
  })

  it.each(['address', 'engine'] as const)("takes no decision for a spelling with a trailing dot or an empty label, which no front carries: a host decided %s for the name is held to the run's certificate in that spelling", (decision) => {
    const names = table([], ['.orv'])
    const verdict = verdictsOf(names)
    names.router.record('shop.orv', decision, undefined)
    expect(verdict('shop.orv', SYSTEM)).toBe(CHROMIUM_VERDICT)
    for (const host of ['shop.orv.', 'shop.orv..', 'a..orv']) {
      expect(verdict(host, SYSTEM), host).toBe(REJECT)
      expect(verdict(host, RUN), host).toBe(ACCEPT)
    }
  })

  it('follows the front when it decides the same host again', () => {
    const names = table([], ['.orv'])
    const verdict = verdictsOf(names)
    names.router.record('shop.orv', 'address', undefined)
    expect(verdict('shop.orv', SYSTEM)).toBe(CHROMIUM_VERDICT)
    names.router.record('shop.orv', 'content', undefined)
    expect(verdict('shop.orv', SYSTEM)).toBe(REJECT)
  })

  it("passes a host on the engine path to Chromium whatever was recorded: a host's decision never moves it off the engine path", () => {
    const names = table([], [])
    names.router.setGroups([engineGroup('.com')])
    names.router.record('example.com', 'content', undefined)
    const verdict = verdictsOf(names)
    expect(verdict('example.com', SYSTEM)).toBe(CHROMIUM_VERDICT)
    expect(verdict('example.com', RUN)).toBe(CHROMIUM_VERDICT)
  })

  it('forgets the decision of a host whose path changed, so it is held to the run\'s certificate again once it is back on the integration path', () => {
    const names = table([], ['.orv'])
    const verdict = verdictsOf(names)
    names.router.record('shop.orv', 'address', undefined)
    names.router.setGroups([engineGroup('.orv')])
    expect(verdict('shop.orv', SYSTEM)).toBe(CHROMIUM_VERDICT)
    names.router.setGroups([integrationGroup('.orv')])
    expect(verdict('shop.orv', SYSTEM)).toBe(REJECT)
  })
})

describe('the route a decision is read under', () => {
  it('reads the decision filed under the route the session\'s front asks on, and no other', () => {
    const names = table([], ['.orv'])
    names.router.record('shop.orv', 'address', 'nym')
    expect(verdictsOf(names, { asks: () => ({ route: 'nym' }) })('shop.orv', SYSTEM)).toBe(CHROMIUM_VERDICT)
    expect(verdictsOf(names, { asks: () => ({ route: undefined }) })('shop.orv', SYSTEM)).toBe(REJECT)
    expect(verdictsOf(names, { asks: () => ({ route: 'socks5' }) })('shop.orv', SYSTEM)).toBe(REJECT)
  })

  it("reads the host's own road for the session that asks on it, whichever tunnel another front filed a decision under", () => {
    const names = table([], ['.orv'])
    names.router.record('shop.orv', 'content', undefined)
    names.router.record('shop.orv', 'address', 'nym')
    const verdict = verdictsOf(names, { asks: () => ({ route: undefined }) })
    expect(verdict('shop.orv', RUN)).toBe(ACCEPT)
    expect(verdict('shop.orv', SYSTEM)).toBe(REJECT)
  })

  it("holds the host to the run's certificate for a session whose front files no decision, whatever another route decided", () => {
    const names = table([], ['.orv'])
    names.router.record('shop.orv', 'address', undefined)
    names.router.record('shop.orv', 'address', 'nym')
    const verdict = verdictsOf(names, { asks: () => undefined })
    expect(verdict('shop.orv', SYSTEM)).toBe(REJECT)
    expect(verdict('shop.orv', RUN)).toBe(ACCEPT)
  })

  it('asks for the route of the session each time, so a session moved to another front is read under the new one', () => {
    const names = table([], ['.orv'])
    names.router.record('shop.orv', 'address', 'nym')
    let asked: AskRoute = { route: undefined }
    const verdict = verdictsOf(names, { asks: () => asked })
    expect(verdict('shop.orv', SYSTEM)).toBe(REJECT)
    asked = { route: 'nym' }
    expect(verdict('shop.orv', SYSTEM)).toBe(CHROMIUM_VERDICT)
  })

  it('asks for the route of a session only for a host on the integration path', () => {
    const names = table([], [])
    const asks = vi.fn((): AskRoute => ({ route: undefined }))
    verdictsOf(names, { asks })('example.com', SYSTEM)
    expect(asks).not.toHaveBeenCalled()
  })
})

describe('the line logged for a refusal', () => {
  it('tells a pending host was claimed but not mapped at launch, so it opens after a restart', () => {
    const refusals: string[] = []
    const verdict = verdictsOf(table([], ['.orv']), { refusals })
    expect(verdict('id.orv', SYSTEM)).toBe(REJECT)
    expect(refusals).toEqual(['[verifier] refused certificate system= for id.orv: its namespace is claimed by an installed resolver but was not mapped at launch, so it reaches DNS and not the verifier, and opens after a restart'])
  })

  it('names the fingerprints and the host process for a mapped host, as before', () => {
    const refusals: string[] = []
    const verdict = verdictsOf(table(['.fixturens'], []), { refusals })
    expect(verdict('site.fixturens', SYSTEM)).toBe(REJECT)
    expect(refusals).toEqual(["[verifier] refused certificate system= for site.fixturens: the verifier's is run= (host running)"])
  })

  it('does not call a name with a trailing dot a pending one', () => {
    const refusals: string[] = []
    const verdict = verdictsOf(table([], []), { refusals })
    expect(verdict('vitalik.eth.', SYSTEM)).toBe(REJECT)
    expect(refusals).toEqual(['[verifier] refused certificate system= for vitalik.eth.: a name written with a trailing dot is not mapped, so it reaches DNS and not the verifier'])
  })
})

describe('the verdicts the network service keeps', () => {
  function proc (names: CertificateNames): (host: string) => void {
    let given: ((request: unknown, callback: (verdict: number) => void) => void) | undefined
    const target = { setCertificateVerifyProc: (check: typeof given) => { given = check } } as unknown as Session
    const inputs: SessionHookInputs = { fingerprint: () => RUN, hostDown: () => undefined, hostAsleep: () => false, startHost: () => {}, listeningGate: {} as SessionHookInputs['listeningGate'], askRouteOf: () => ({ route: undefined }) }
    installCertificateCheck(target, inputs, names)
    return (host) => { given?.({ hostname: host, certificate: { fingerprint: SYSTEM }, errorCode: 0 }, () => {}) }
  }

  it('are remembered per host: the check notes each connection it judges, in any case, and none it was not asked about', () => {
    const consulted: string[] = []
    const ask = proc({ ...table([], ['.orv']), memory: { consulted: (host) => consulted.push(host) } })
    ask('Shop.orv')
    ask('vitalik.eth')
    expect(consulted).toEqual(['Shop.orv', 'vitalik.eth'])
  })

  it('tell a failure the check did not give from one it did, once the table has moved', () => {
    const names = table([], ['.orv'])
    const memory = createVerdictMemory(names.router)
    const ask = proc({ ...names, memory })
    const begun = Date.now()
    ask('shop.orv')
    vi.advanceTimersByTime(5)
    names.router.setGroups([engineGroup('.orv')])
    expect(memory.mayBeKept('shop.orv', begun + 10)).toBe(true)
    ask('shop.orv')
    expect(memory.mayBeKept('shop.orv', begun + 10)).toBe(false)
  })
})
