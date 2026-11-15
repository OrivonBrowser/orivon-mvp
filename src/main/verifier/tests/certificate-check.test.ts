import { describe, expect, it } from 'vitest'
import type { NameDecision, NamePath } from '../../../protocols/name-router.js'
import { ACCEPT, CHROMIUM_VERDICT, REJECT, certificateJudgeOf, verifierCertificateVerdict } from '../certificate-check.js'
import type { CertificateJudge } from '../certificate-check.js'

const RUN = 'sha256/run='
const SITE = 'sha256/site='

describe('who judges the certificate of a host', () => {
  const table: ReadonlyArray<readonly [NamePath, NameDecision | undefined, CertificateJudge]> = [
    ['engine', undefined, 'chromium'],
    ['engine', 'content', 'chromium'],
    ['engine', 'address', 'chromium'],
    ['engine', 'engine', 'chromium'],
    ['integration', 'address', 'chromium'],
    ['integration', 'engine', 'chromium'],
    ['integration', 'content', 'run'],
    ['integration', undefined, 'run']
  ]

  it.each(table)('on the %s path, decided %s, is judged by %s', (path, decision, judge) => {
    expect(certificateJudgeOf(path, decision)).toBe(judge)
  })

  it('holds a host on the integration path to this run\'s certificate until a front has decided it otherwise', () => {
    expect(certificateJudgeOf('integration', undefined)).toBe('run')
  })
})

describe('the verdict on a certificate', () => {
  it("accepts a host this run's certificate judges only with the fingerprint the verifier reported", () => {
    expect(verifierCertificateVerdict('run', RUN, RUN)).toBe(ACCEPT)
  })

  it("never accepts the certificate a site shows for itself where this run's is the only one that passes", () => {
    expect(verifierCertificateVerdict('run', SITE, RUN)).toBe(REJECT)
  })

  it('refuses every certificate before the verifier has reported one', () => {
    expect(verifierCertificateVerdict('run', RUN, undefined)).toBe(REJECT)
    expect(verifierCertificateVerdict('run', SITE, undefined)).toBe(REJECT)
  })

  it("leaves the verdict to Chromium, whatever certificate is shown, where Chromium judges: this run's certificate is never accepted there on its fingerprint", () => {
    expect(verifierCertificateVerdict('chromium', SITE, RUN)).toBe(CHROMIUM_VERDICT)
    expect(verifierCertificateVerdict('chromium', RUN, RUN)).toBe(CHROMIUM_VERDICT)
    expect(verifierCertificateVerdict('chromium', RUN, undefined)).toBe(CHROMIUM_VERDICT)
  })
})
