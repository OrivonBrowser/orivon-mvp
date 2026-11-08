import { describe, expect, it } from 'vitest'
import { createServer } from 'node:net'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { ACCEPT, CHROMIUM_VERDICT, REJECT, refusalNote, unroutedRefusalNote, verifierCertificateVerdict } from '../certificate-check.js'
import { loopbackPort } from '../loopback-port.js'
import { answerNamesHere, composeResolverRules } from '../resolver-rules.js'

describe('composeResolverRules', () => {
  const suffixes = BUILTIN_ADDRESSES.routedSuffixes()
  const ONION = 'MAP *.onion ~NOTFOUND,MAP *.onion. ~NOTFOUND,MAP onion ~NOTFOUND'

  it('puts developer names first, then every protocol host, then the rules already given', () => {
    expect(composeResolverRules({ devClauses: 'MAP freetube.eth 127.0.0.1:8875', port: 40001, suffixes, existing: 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1' }))
      .toBe('MAP freetube.eth 127.0.0.1:8875,MAP *.eth 127.0.0.1:40001,MAP *.orivon 127.0.0.1:40001,MAP *.localhost 127.0.0.1,MAP * ~NOTFOUND, EXCLUDE 127.0.0.1,' + ONION)
  })

  it('maps every .localhost name to the IPv4 loopback address, ahead of any rule already given, so a page under one never reaches an IPv6 server', () => {
    const rules = composeResolverRules({ devClauses: '', port: 40001, suffixes, existing: 'MAP * ~NOTFOUND' })
    expect(rules.indexOf('MAP *.localhost 127.0.0.1')).toBeGreaterThan(-1)
    expect(rules.indexOf('MAP *.localhost 127.0.0.1')).toBeLessThan(rules.indexOf('MAP * ~NOTFOUND'))
  })

  it('is the protocol clauses and the localhost clause when nothing else is given, and the localhost clause even with no suffix', () => {
    expect(composeResolverRules({ devClauses: '', port: 40001, suffixes, existing: '' }))
      .toBe('MAP *.eth 127.0.0.1:40001,MAP *.orivon 127.0.0.1:40001,MAP *.localhost 127.0.0.1,' + ONION)
    expect(composeResolverRules({ devClauses: '', port: 40001, suffixes: [], existing: '' })).toBe('MAP *.localhost 127.0.0.1,' + ONION)
  })

  it('refuses every onion name after the rules already given, so no resolver is asked for one and a rule of a test run still wins', () => {
    const rules = composeResolverRules({ devClauses: '', port: 40001, suffixes, existing: 'MAP abc.onion 127.0.0.1:9' })
    expect(rules.split(',').slice(-3)).toEqual(['MAP *.onion ~NOTFOUND', 'MAP *.onion. ~NOTFOUND', 'MAP onion ~NOTFOUND'])
    expect(rules.indexOf('MAP abc.onion 127.0.0.1:9')).toBeLessThan(rules.indexOf('MAP *.onion ~NOTFOUND'))
  })
})

describe('answerNamesHere', () => {
  const suffixes = BUILTIN_ADDRESSES.routedSuffixes()

  it('sets the resolver rules after the ones already given and exempts the names from an environment proxy', () => {
    const switches = new Map([['host-resolver-rules', 'MAP test.example 127.0.0.1']])
    const env: Record<string, string | undefined> = { http_proxy: 'http://127.0.0.1:3128', no_proxy: 'localhost' }
    answerNamesHere({ getSwitchValue: (name) => switches.get(name) ?? '', appendSwitch: (name, value) => { switches.set(name, value) } }, env, { devClauses: '', port: 40001, suffixes })
    expect(switches.get('host-resolver-rules')).toContain('MAP *.eth 127.0.0.1:40001')
    expect(switches.get('host-resolver-rules')).toContain('MAP test.example 127.0.0.1')
    expect(env.no_proxy).toBe('localhost,.eth,.orivon')
    expect(env.NO_PROXY).toBe('localhost,.eth,.orivon')
    expect(env.http_proxy).toBe('http://127.0.0.1:3128')
  })
})

describe('verifierCertificateVerdict', () => {
  const RUN = 'sha256/abc='
  const routed = (host: string): boolean => BUILTIN_ADDRESSES.routesToVerifier(host)
  const verdict = (host: string, fingerprint: string, expected: string | undefined): number => verifierCertificateVerdict(host, fingerprint, expected, routed)

  it("accepts a .eth or address host only with the run's fingerprint", () => {
    expect(verdict('bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon', RUN, RUN)).toBe(ACCEPT)
    expect(verdict('ipfs.orivon', 'sha256/other=', RUN)).toBe(REJECT)
    expect(verdict('vitalik.eth', RUN, RUN)).toBe(ACCEPT)
    expect(verdict('Vitalik.ETH', RUN, RUN)).toBe(ACCEPT)
    expect(verdict('vitalik.eth', 'sha256/other=', RUN)).toBe(REJECT)
  })

  it('rejects every .eth host before the verifier has reported a certificate', () => {
    expect(verdict('vitalik.eth', RUN, undefined)).toBe(REJECT)
  })

  it("leaves every other host to Chromium's own verdict, even with the run's certificate", () => {
    expect(verdict('example.com', RUN, RUN)).toBe(CHROMIUM_VERDICT)
    expect(verdict('eth.example.com', RUN, RUN)).toBe(CHROMIUM_VERDICT)
  })
})

describe('refusalNote', () => {
  it('names the host, both fingerprints cut short, and the host process state', () => {
    expect(refusalNote('app.eth', 'sha256/AAAABBBBCCCCDDDDEEEEFFFF=', 'sha256/ZZZZYYYYXXXXWWWWVVVV=', 'running'))
      .toBe("[verifier] refused certificate AAAABBBBCCCCDDDD for app.eth: the verifier's is ZZZZYYYYXXXXWWWW (host running)")
  })

  it('says when no verifier certificate was known yet', () => {
    expect(refusalNote('app.eth', 'sha256/AAAABBBBCCCCDDDDEEEE=', undefined, 'asleep'))
      .toBe('[verifier] refused certificate AAAABBBBCCCCDDDD for app.eth: no verifier certificate was known (host asleep)')
  })
})

describe('unroutedRefusalNote', () => {
  it('says a claimed namespace was not mapped at launch and opens after a restart', () => {
    expect(unroutedRefusalNote('id.orv', 'sha256/AAAABBBBCCCCDDDDEEEEFFFF='))
      .toBe('[verifier] refused certificate AAAABBBBCCCCDDDD for id.orv: its namespace is claimed by an installed resolver but was not mapped at launch, so it reaches DNS and not the verifier, and opens after a restart')
  })

  it('says a name with a trailing dot is not mapped, whatever its namespace', () => {
    expect(unroutedRefusalNote('vitalik.eth.', 'sha256/AAAABBBBCCCCDDDDEEEEFFFF='))
      .toBe('[verifier] refused certificate AAAABBBBCCCCDDDD for vitalik.eth.: a name written with a trailing dot is not mapped, so it reaches DNS and not the verifier')
  })
})

describe('loopbackPort', () => {
  it('returns one free port, the same every call', async () => {
    const port = loopbackPort()
    expect(loopbackPort()).toBe(port)
    const server = createServer()
    await new Promise<void>((resolve, reject) => { server.once('error', reject).listen(port, '127.0.0.1', resolve) })
    server.close()
  })
})
