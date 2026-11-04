import { describe, expect, it } from 'vitest'
import { buildPayload } from '../report-payload.js'
import { reportMarkdown } from '../report-text.js'
import { CHOICES, PROBLEM, sources } from './report-fixtures.js'

describe('reportMarkdown', () => {
  const text = reportMarkdown(buildPayload(sources()))

  it('carries the description, the crash, the stack and the diagnostics', () => {
    expect(text).toContain('**Orivon 0.1.0**')
    expect(text).toContain('## What happened\n\nIt crashed.')
    expect(text).toContain('renderer in tab at 2026-10-07T11:00:00Z: crashed, exit code 133')
    expect(text).toContain('<summary>Stack</summary>')
    expect(text).toContain('"commit": "abcdef012345"')
    expect(text).toContain('<summary>Recent log (2 lines)</summary>')
  })

  it('leaves out the contact address and the dump', () => {
    expect(text).not.toContain('ann@example.org')
    expect(text).not.toContain('AAECAw==')
    expect(text).not.toContain('bytes of binary')
  })

  it('omits what was not chosen', () => {
    const bare = reportMarkdown(buildPayload(sources({ crash: undefined, choices: { ...CHOICES, crashId: null, diagnostics: false, log: false, page: false, dump: false } })))
    expect(bare).toBe('**Orivon 0.1.0**\n\n## What happened\n\nIt crashed.\n')
  })

  it('cannot be broken out of by backticks in the text', () => {
    const tricky = reportMarkdown(buildPayload(sources({ log: ['```', 'after'] })))
    expect(tricky).toContain('````\n')
  })

  describe('about a problem', () => {
    const about = { ...CHOICES, crashId: null, problemId: PROBLEM.id }
    const problemText = reportMarkdown(buildPayload(sources({ choices: about, crash: undefined, problem: PROBLEM })))

    it('says which problem, in the words shown, with its code, how often it was noted and the log line to look for', () => {
      expect(problemText).toContain('## Problem\n\nipfs-node: The IPFS node did not start. (exit-1)\n\nNoted 3 times, first at 2026-10-07T10:30:00Z, last at 2026-10-07T10:45:00Z. Its log line begins `[problem 89abcdef01234567]`.')
      expect(problemText).not.toContain('## Crash')
    })

    it('says once for a problem noted once, and leaves out a code there is none of', () => {
      const { code: _code, ...plain } = { ...PROBLEM, count: 1 }
      const noted = reportMarkdown(buildPayload(sources({ choices: about, crash: undefined, problem: plain })))
      expect(noted).toContain('ipfs-node: The IPFS node did not start.\n\nNoted once,')
    })

    it('is left out with the technical details it travels in, and when no problem was chosen', () => {
      expect(reportMarkdown(buildPayload(sources({ choices: { ...about, diagnostics: false }, crash: undefined, problem: PROBLEM })))).not.toContain('## Problem')
      expect(text).not.toContain('## Problem')
    })
  })
})
