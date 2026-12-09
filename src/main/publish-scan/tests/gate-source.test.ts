import { describe, expect, it } from 'vitest'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { createPublishGate } from '../gate.js'
import type { PublishGateDeps } from '../gate.js'
import { ASK_THE_AGENT, EXCLUDE_FILES, PUBLISH_ANYWAY } from '../sheet.js'
import type { ScanSource } from '../types.js'
import { FAKE_SECRETS, memorySource } from './fixtures.test-helpers.js'

const SITE = 'site:https://a.example'
const CLEAN = { 'index.html': '<h1>hi</h1>', 'a.txt': 'plain' }
const LEAKING = { 'index.html': '<h1>hi</h1>', 'src/config.js': `const key = "${FAKE_SECRETS['github'] ?? ''}"` }

function setup (overrides: Partial<PublishGateDeps> = {}) {
  const asked: QuestionSpec[] = []
  const answer: { current: Partial<QuestionResult> } = { current: { response: EXCLUDE_FILES, clicked: true } }
  const gate = createPublishGate({
    // The content of a call that names a source is never read through the host's reader: asking either is a failure of the test.
    verifier: { verifierIpfsFolder: async () => { throw new Error('the host reader was used') }, verifierIpfsGet: async () => { throw new Error('the host reader was used') } },
    keeps: async () => { throw new Error('the kept store was asked') },
    ask: async (_sender, spec) => { asked.push(spec); return { response: 0, checkboxChecked: false, ...answer.current } },
    log: () => {},
    ...overrides
  })
  return { gate, asked, answer }
}

const named = (source: ScanSource, name = 'FIXTURE\nscan\nupload-1') => ({ name, source })

describe('checkSource: what the integration that answers the call reads out', () => {
  it('passes content with nothing that blocks, without a sheet, and reads only through the source it is given', async () => {
    const { gate, asked } = setup()
    const source = memorySource(CLEAN)
    const verdict = await gate.checkSource(SITE, named(source))
    expect(verdict).toMatchObject({ ok: true, via: 'clean' })
    expect(asked).toEqual([])
    expect(source.reads.sort()).toEqual(['a.txt', 'index.html'])
    expect(gate.stats.reading()).toMatchObject({ scans: 1, clean: 1 })
  })

  it('shows the sheet with what was found, and Exclude tells the caller which files to drop', async () => {
    const { gate, asked } = setup()
    const verdict = await gate.checkSource(SITE, named(memorySource(LEAKING)), { origin: 'https://a.example' })
    expect(asked).toHaveLength(1)
    expect(asked[0]?.detail).toContain('src/config.js (line 1)')
    expect(verdict).toMatchObject({ ok: false, answer: 'exclude', exclude: ['src/config.js'] })
  })

  it('does not let content through that it could not read: a file the source fails to give is a finding that blocks', async () => {
    const { gate, asked, answer } = setup()
    answer.current = { response: ASK_THE_AGENT, clicked: true }
    const verdict = await gate.checkSource(SITE, named(memorySource(CLEAN, { failing: { 'a.txt': 'unavailable' } })))
    expect(asked).toHaveLength(1)
    expect(verdict).toMatchObject({ ok: false, answer: 'ask-agent' })
    expect(!verdict.ok && 'findings' in verdict && verdict.findings.map((finding) => `${finding.kind} ${finding.path}`)).toEqual(['unreadable a.txt'])
  })

  it('does not let content through when the source cannot list the folder at all', async () => {
    const { gate } = setup()
    const verdict = await gate.checkSource(SITE, named(memorySource(CLEAN, { failing: { '/': 'unavailable' } })))
    expect(verdict.ok).toBe(false)
  })

  it('is unscanned when the scan is stopped, and nothing is asked or remembered', async () => {
    const { gate, asked } = setup()
    const controller = new AbortController()
    const source = memorySource(LEAKING, { delay: async () => { controller.abort() } })
    const verdict = await gate.checkSource(SITE, named(source), { signal: controller.signal })
    expect(verdict).toMatchObject({ ok: false, answer: 'unscanned', reason: 'cancelled' })
    expect(asked).toEqual([])
    expect(gate.answers.size).toBe(0)
  })

  it('answers an agent in Auto with Ask the agent, publishes nothing and keeps nothing, so the same content asks in Manual', async () => {
    const { gate, asked } = setup({ answeredByMode: (party, question) => party === SITE && question === 'scan-to-agent' })
    const verdict = await gate.checkSource(SITE, named(memorySource(LEAKING)))
    expect(verdict).toMatchObject({ ok: false, answer: 'ask-agent' })
    expect(asked).toEqual([])
    expect(gate.answers.size).toBe(0)
  })
})

describe('checkSource: an answer is kept for what was found, never for a name the caller chose', () => {
  it('does not ask again for the same name with the same findings, and does for other findings under that name or the same findings under another name', async () => {
    const { gate, asked, answer } = setup()
    answer.current = { response: PUBLISH_ANYWAY, clicked: true }
    const first = await gate.checkSource(SITE, named(memorySource(LEAKING), 'name-one'))
    expect(first).toMatchObject({ ok: true, via: 'answered' })
    expect(asked).toHaveLength(1)
    const again = await gate.checkSource(SITE, named(memorySource(LEAKING), 'name-one'))
    expect(again).toEqual(first)
    expect(asked).toHaveLength(1)
    // The same name now holds other files: the answer given for the first ones covers none of what the second holds.
    const other = { ...LEAKING, 'src/other.js': `const token = "${FAKE_SECRETS['github'] ?? ''}"` }
    await gate.checkSource(SITE, named(memorySource(other), 'name-one'))
    expect(asked).toHaveLength(2)
    await gate.checkSource(SITE, named(memorySource(LEAKING), 'name-two'))
    expect(asked).toHaveLength(3)
    expect(gate.stats.reading().answers).toMatchObject({ publish: 3, remembered: 1 })
  })

  it('never lets a remembered answer pass content that is clean or different: every call reads its content first', async () => {
    const { gate, answer } = setup()
    answer.current = { response: PUBLISH_ANYWAY, clicked: true }
    await gate.checkSource(SITE, named(memorySource(LEAKING), 'reused-id'))
    const source = memorySource({ ...LEAKING, 'extra/key.js': `const key = "${FAKE_SECRETS['github'] ?? ''}"` })
    const verdict = await gate.checkSource(SITE, named(source, 'reused-id'))
    expect(source.reads.length, 'the second content was read in full').toBeGreaterThan(0)
    expect(verdict).toMatchObject({ ok: true, via: 'answered' })
    expect(gate.stats.reading().answers).toMatchObject({ publish: 2, remembered: 0 })
  })

  it('keeps an answer for the caller that gave it alone, and asks again after a Delete of its site retired its partitions', async () => {
    let retirements = 0
    const { gate, asked, answer } = setup({ retirementsOf: () => retirements })
    answer.current = { response: PUBLISH_ANYWAY, clicked: true }
    await gate.checkSource(SITE, named(memorySource(LEAKING)))
    await gate.checkSource('site:https://b.example', named(memorySource(LEAKING)))
    expect(asked).toHaveLength(2)
    await gate.checkSource(SITE, named(memorySource(LEAKING)))
    expect(asked).toHaveLength(2)
    retirements = 1
    await gate.checkSource(SITE, named(memorySource(LEAKING)))
    expect(asked).toHaveLength(3)
  })

  it('treats a sheet closed without an answer as no answer: nothing is published or remembered', async () => {
    const { gate, answer } = setup()
    answer.current = { response: ASK_THE_AGENT }
    const verdict = await gate.checkSource(SITE, named(memorySource(LEAKING)))
    expect(verdict).toMatchObject({ ok: false, answer: 'dismissed' })
    expect(gate.answers.size).toBe(0)
  })

  it('forgets what it was told when cached data is cleared, as for a content id', async () => {
    const { gate, asked, answer } = setup()
    answer.current = { response: PUBLISH_ANYWAY, clicked: true }
    await gate.checkSource(SITE, named(memorySource(LEAKING)))
    gate.answers.clear()
    await gate.checkSource(SITE, named(memorySource(LEAKING)))
    expect(asked).toHaveLength(2)
  })
})
