import { afterEach, describe, expect, it } from 'vitest'
import { MASK } from '../../../protocols/verifier-host/light-client/endpoint-mask.js'
import { redactAddresses } from '../../diagnostics/address-redact.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { SUMMARY_CHARS } from '../../diagnostics/problem-notes.js'
import type { LocalGrantOutcome, LocalManifestRefusal } from '../grant-without-install.js'
import { LOCAL_MANIFEST_REFUSALS, noteLocalManifestRefusal } from '../local-manifest-note.js'

afterEach(() => { setProblemNoter(() => undefined) })

const ORIGIN = 'http://127.0.0.1:5173'

/** One refusal of each kind `grantWithoutInstall` can give, with the reason it words. */
const REFUSED: ReadonlyArray<readonly [LocalManifestRefusal, string]> = [
  ['fetch-failed', 'manifest fetch failed: ECONNREFUSED'],
  ['http-status', 'manifest fetch returned HTTP 404'],
  ['too-large', 'manifest exceeds 65536 bytes'],
  ['not-json', 'manifest is not valid JSON'],
  ['invalid-manifest', 'manifest rejected: id is missing'],
  ['widens-held-grants', 'the manifest now asks for more than this session granted; restart Orivon to be asked again']
]

function seen (): NewProblem[] {
  const notes: NewProblem[] = []
  setProblemNoter((problem) => { notes.push(problem); return '0123456789abcdef' })
  return notes
}

describe('noteLocalManifestRefusal', () => {
  it.each(REFUSED)('notes a manifest refused as %s for orivon://report, in the area of app installs, with the origin and the reason for the log only', (kind, reason) => {
    const notes = seen()
    const outcome: LocalGrantOutcome = { outcome: 'rejected', reason, kind }

    noteLocalManifestRefusal(ORIGIN, outcome)

    expect(notes).toEqual([{ area: 'app-install', summary: LOCAL_MANIFEST_REFUSALS[kind], code: `local-manifest:${kind}`, detail: `${ORIGIN} ${reason}` }])
  })

  it('notes nothing for an origin that was granted, newly registered or not', () => {
    const notes = seen()

    noteLocalManifestRefusal(ORIGIN, { outcome: 'granted-without-install', canonicalOrigin: ORIGIN, newlyRegistered: true })
    noteLocalManifestRefusal(ORIGIN, { outcome: 'granted-without-install', canonicalOrigin: ORIGIN, newlyRegistered: false })

    expect(notes).toEqual([])
  })

  it('has one distinct sentence for every kind, short enough to be kept whole, and no kind the refusals above leave out', () => {
    const words = Object.values(LOCAL_MANIFEST_REFUSALS)

    expect(Object.keys(LOCAL_MANIFEST_REFUSALS).sort()).toEqual(REFUSED.map(([kind]) => kind).sort())
    expect(new Set(words).size).toBe(words.length)
    for (const sentence of words) {
      expect(sentence.length).toBeLessThanOrEqual(SUMMARY_CHARS)
      expect(sentence).not.toMatch(/:\/\//)
    }
  })

  it('writes a code a note accepts for every kind', () => {
    for (const [kind] of REFUSED) expect(`local-manifest:${kind}`).toMatch(/^[A-Za-z0-9_.:-]{1,64}$/)
  })

  // The detail reaches the log line, and a report cuts the addresses of its log (diagnostics/address-redact.ts): a loopback
  // address keeps its host and port, since which local service refused is what the report is read for, and a developer
  // `.eth` name that points at this computer is cut like any name.
  it('is cut in a report\'s log to the loopback host and port, and a developer .eth name to its last label', () => {
    const detail = (origin: string): string => `${origin} manifest fetch returned HTTP 404`

    expect(redactAddresses(detail('http://127.0.0.1:5173'))).toBe(detail('http://127.0.0.1:5173'))
    expect(redactAddresses(detail('http://localhost:3000'))).toBe(detail('http://localhost:3000'))
    expect(redactAddresses(detail('http://[::1]:8080'))).toBe(detail('http://[::1]:8080'))
    expect(redactAddresses(detail('http://thelounge.orivonstack.eth'))).toBe(`http://${MASK}.eth manifest fetch returned HTTP 404`)
  })
})
