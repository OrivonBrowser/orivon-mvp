import type { Session } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { ProtocolAddresses } from '../../../protocols/address.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../../protocols/installed-names.js'
import { ACCEPT, CHROMIUM_VERDICT, REJECT } from '../certificate-check.js'
import type { SessionHookInputs } from '../session-hooks.js'

vi.mock('electron', () => ({ webContents: {} }))
vi.useFakeTimers()

const { closePooledConnections, installCertificateCheck } = await import('../session-hooks.js')

const RUN = 'sha256/run='
const SYSTEM = 'sha256/system='

type Verdict = (host: string, presented: string) => number

/** The verify proc `installCertificateCheck` gives a session, asked for the verdict on a host and the fingerprint it presents. */
function verdictsOf (addresses: ProtocolAddresses, verifierKnown = true, refusals: string[] = []): Verdict {
  let proc: ((request: unknown, callback: (verdict: number) => void) => void) | undefined
  const target = { setCertificateVerifyProc: (given: typeof proc) => { proc = given }, closeAllConnections: async () => {} } as unknown as Session
  const inputs: SessionHookInputs = { fingerprint: () => verifierKnown ? RUN : undefined, hostDown: () => undefined, hostAsleep: () => false, startHost: () => {}, listeningGate: {} as SessionHookInputs['listeningGate'] }
  const noise = vi.spyOn(console, 'error').mockImplementation(() => {})
  installCertificateCheck(target, inputs, addresses)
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

function table (mapped: readonly string[], claimed: readonly string[]): ProtocolAddresses {
  const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
  addresses.mapNamespaces(installedNamesDescriptor(mapped))
  addresses.claimNamespaces(installedNamesDescriptor(claimed))
  return addresses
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
    const verdict = verdictsOf(table([], ['.orv']), false)
    expect(verdict('id.orv', RUN)).toBe(REJECT)
    expect(verdict('id.orv', SYSTEM)).toBe(REJECT)
  })

  it("leaves a host under no mapped or claimed namespace to Chromium, even with the run's certificate", () => {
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

  it('follows a claim made after the session was set up, and one withdrawn', () => {
    const addresses = table([], [])
    const verdict = verdictsOf(addresses)
    expect(verdict('id.orv', SYSTEM)).toBe(CHROMIUM_VERDICT)
    addresses.claimNamespaces(installedNamesDescriptor(['.orv']))
    expect(verdict('id.orv', SYSTEM)).toBe(REJECT)
    addresses.claimNamespaces(undefined)
    expect(verdict('id.orv', SYSTEM)).toBe(CHROMIUM_VERDICT)
  })
})

describe('the line logged for a refusal', () => {
  it('tells a pending host was claimed but not mapped at launch, so it opens after a restart', () => {
    const refusals: string[] = []
    const verdict = verdictsOf(table([], ['.orv']), true, refusals)
    expect(verdict('id.orv', SYSTEM)).toBe(REJECT)
    expect(refusals).toEqual(['[verifier] refused certificate system= for id.orv: its namespace is claimed by an installed resolver but was not mapped at launch, so it reaches DNS and not the verifier, and opens after a restart'])
  })

  it('names the fingerprints and the host process for a mapped host, as before', () => {
    const refusals: string[] = []
    const verdict = verdictsOf(table(['.fixturens'], []), true, refusals)
    expect(verdict('site.fixturens', SYSTEM)).toBe(REJECT)
    expect(refusals).toEqual(["[verifier] refused certificate system= for site.fixturens: the verifier's is run= (host running)"])
  })

  it('does not call a name with a trailing dot a pending one', () => {
    const refusals: string[] = []
    const verdict = verdictsOf(table([], []), true, refusals)
    expect(verdict('vitalik.eth.', SYSTEM)).toBe(REJECT)
    expect(refusals).toEqual(['[verifier] refused certificate system= for vitalik.eth.: a name written with a trailing dot is not mapped, so it reaches DNS and not the verifier'])
  })
})

describe('closing the pooled connections', () => {
  const inputs: SessionHookInputs = { fingerprint: () => RUN, hostDown: () => undefined, hostAsleep: () => false, startHost: () => {}, listeningGate: {} as SessionHookInputs['listeningGate'] }
  const sessionThat = (closes: () => Promise<void>): { session: Session, closed: ReturnType<typeof vi.fn> } => {
    const closed = vi.fn(closes)
    return { session: { setCertificateVerifyProc: () => {}, closeAllConnections: closed } as unknown as Session, closed }
  }

  it('ends the connections of every session the certificate check is on, and of no other', async () => {
    const first = sessionThat(async () => {})
    const second = sessionThat(async () => {})
    const bystander = sessionThat(async () => {})
    installCertificateCheck(first.session, inputs, table([], []))
    installCertificateCheck(second.session, inputs, table([], []))
    await closePooledConnections()
    expect(first.closed).toHaveBeenCalledTimes(1)
    expect(second.closed).toHaveBeenCalledTimes(1)
    expect(bystander.closed).not.toHaveBeenCalled()
  })

  it('still closes the others when one session cannot, and says so in the log', async () => {
    const broken = sessionThat(async () => { throw new Error('gone') })
    const sound = sessionThat(async () => {})
    installCertificateCheck(broken.session, inputs, table([], []))
    installCertificateCheck(sound.session, inputs, table([], []))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await closePooledConnections()
    const lines = warn.mock.calls.map((call) => String(call[0]))
    warn.mockRestore()
    expect(sound.closed).toHaveBeenCalledTimes(1)
    expect(lines.filter((line) => line.includes('could not be ended') && line.includes('gone'))).toHaveLength(1)
  })
})
