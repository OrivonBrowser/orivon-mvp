import { describe, expect, it } from 'vitest'
import { createServer } from 'node:net'
import { NameRouter } from '../../../protocols/name-router.js'
import { ACCEPT, CHROMIUM_VERDICT, REJECT, certificateJudgeOf, refusalNote, unroutedRefusalNote, verifierCertificateVerdict } from '../certificate-check.js'
import { loopbackPort } from '../loopback-port.js'
import { answerNamesHere, composeResolverRules } from '../resolver-rules.js'

describe('composeResolverRules', () => {
  const TUNNELLED = 'MAP *.tunnelled ~NOTFOUND,MAP *.tunnelled. ~NOTFOUND'

  it('puts developer names first, then the rules already given, and maps no name a protocol serves', () => {
    expect(composeResolverRules({ devClauses: 'MAP freetube.eth 127.0.0.1:8875', existing: 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1' }))
      .toBe('MAP freetube.eth 127.0.0.1:8875,MAP *.localhost 127.0.0.1,MAP * ~NOTFOUND, EXCLUDE 127.0.0.1')
  })

  it('maps every .localhost name to the IPv4 loopback address, ahead of any rule already given, so a page under one never reaches an IPv6 server', () => {
    const rules = composeResolverRules({ devClauses: '', existing: 'MAP * ~NOTFOUND' })
    expect(rules.indexOf('MAP *.localhost 127.0.0.1')).toBeGreaterThan(-1)
    expect(rules.indexOf('MAP *.localhost 127.0.0.1')).toBeLessThan(rules.indexOf('MAP * ~NOTFOUND'))
  })

  it('is the localhost clause alone when nothing else is given: no suffix of a protocol, no root-dot spelling, no port of the verifier', () => {
    const rules = composeResolverRules({ devClauses: '', existing: '' })
    expect(rules).toBe('MAP *.localhost 127.0.0.1')
    for (const clause of rules.split(',')) {
      expect(clause, clause).not.toMatch(/\.(eth|orivon)\b/)
      expect(clause, clause).not.toMatch(/127\.0\.0\.1:\d/)
    }
  })

  it('refuses every name under each domain found for a proxy, with and without the root dot, after the rules already given, so no resolver is asked for one and a rule of a test run still wins', () => {
    const rules = composeResolverRules({ devClauses: '', existing: 'MAP abc.tunnelled 127.0.0.1:9', found: ['.tunnelled', 'alt'] })
    expect(rules).toContain(TUNNELLED)
    expect(rules).toContain('MAP *.alt ~NOTFOUND,MAP *.alt. ~NOTFOUND')
    expect(rules.indexOf('MAP abc.tunnelled 127.0.0.1:9')).toBeLessThan(rules.indexOf('MAP *.tunnelled ~NOTFOUND'))
  })

  it('writes a clause only for a text that is a top-level domain\'s label, so nothing a record held could add a clause or an address', () => {
    const rules = composeResolverRules({ devClauses: '', existing: '', found: ['.a b', '.x,MAP * 127.0.0.1', '.tunnelled\n', '', '.', '.tunnelled'] })
    expect(rules).toBe(`MAP *.localhost 127.0.0.1,${TUNNELLED}`)
  })
})

describe('answerNamesHere', () => {
  it('sets the resolver rules after the ones already given', () => {
    const switches = new Map([['host-resolver-rules', 'MAP test.example 127.0.0.1']])
    answerNamesHere({ getSwitchValue: (name) => switches.get(name) ?? '', appendSwitch: (name, value) => { switches.set(name, value) } }, { devClauses: '' })
    expect(switches.get('host-resolver-rules')).toContain('MAP test.example 127.0.0.1')
    expect(switches.get('host-resolver-rules')).not.toContain('MAP *.eth')
  })
})

describe('verifierCertificateVerdict', () => {
  const RUN = 'sha256/abc='
  const router = new NameRouter()
  router.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: 'builtin:ens', state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] }])
  const verdict = (host: string, fingerprint: string, expected: string | undefined): number => verifierCertificateVerdict(certificateJudgeOf(router.pathOf(host), undefined), fingerprint, expected)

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
  it('says a name with a trailing dot is refused by the front that would carry it, whatever its namespace, and that another server answered', () => {
    for (const host of ['vitalik.eth.', 'id.orv.']) {
      expect(unroutedRefusalNote(host, 'sha256/AAAABBBBCCCCDDDDEEEEFFFF='))
        .toBe(`[verifier] refused certificate AAAABBBBCCCCDDDD for ${host}: a name written with a trailing dot is refused by the front that would carry it to the verifier, so another server answered`)
    }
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
