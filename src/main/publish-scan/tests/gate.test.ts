import { describe, expect, it, vi } from 'vitest'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { createPublishGate } from '../gate.js'
import type { PublishGateDeps } from '../gate.js'
import { ASK_THE_AGENT, EXCLUDE_FILES, PUBLISH_ANYWAY } from '../sheet.js'
import { FAKE_SECRETS, XMP_PACKET, jpegOf, memorySource, tiffOf } from './fixtures.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'
const SITE = {
  'index.html': '<h1>hi</h1>',
  'src/config.js': `const key = "${FAKE_SECRETS['github'] ?? ''}"`,
  'img/team.jpg': jpegOf({ exif: tiffOf({ gps: [2, 4] }) }),
  'img/logo.png': 'not an image'
}

interface Setup {
  readonly gate: ReturnType<typeof createPublishGate>
  readonly asked: QuestionSpec[]
  readonly lines: string[]
  readonly pins: string[]
  readonly answer: { current: Partial<QuestionResult> }
}

function setup (files: Parameters<typeof memorySource>[0] = SITE, overrides: Partial<PublishGateDeps> = {}): Setup {
  const source = memorySource(files)
  const asked: QuestionSpec[] = []
  const lines: string[] = []
  const pins = [CID]
  const answer: { current: Partial<QuestionResult> } = { current: { response: EXCLUDE_FILES, clicked: true } }
  const gate = createPublishGate({
    verifier: {
      verifierIpfsPins: async () => ({ ok: true, pins: pins.map((cid) => ({ cid })) }) as HostReplies['ipfs-pins'],
      verifierIpfsFolder: async (_p, _c, path) => {
        const reply = await source.folder(path ?? '', new AbortController().signal)
        return (reply.ok ? { ok: true, kind: reply.kind, entries: reply.entries, more: reply.more } : { ok: false, failure: reply.failure === 'cancelled' ? 'unavailable' : reply.failure, reason: 'x' }) as HostReplies['ipfs-folder']
      },
      verifierIpfsGet: async (_p, _c, path) => {
        const reply = await source.file(path ?? '', new AbortController().signal)
        return (reply.ok ? { ok: true, bytes: reply.bytes } : { ok: false, failure: reply.failure === 'cancelled' ? 'unavailable' : reply.failure, reason: 'x' }) as HostReplies['ipfs-get']
      }
    },
    ask: async (_sender, spec) => { asked.push(spec); return { response: 0, checkboxChecked: false, ...answer.current } },
    log: (line) => { lines.push(line) },
    ...overrides
  })
  return { gate, asked, lines, pins, answer }
}

describe('checkBeforePublish', () => {
  it('passes a CID with nothing that blocks, without a sheet, and hands back the warnings', async () => {
    const { gate, asked } = setup({ 'index.html': '<script src="https://cdn.example.org/x.js"></script>', 'a.txt': 'plain' })
    const verdict = await gate.checkBeforePublish('site:https://a.example', CID)
    expect(verdict).toMatchObject({ ok: true, via: 'clean' })
    expect(verdict.ok && verdict.warnings.map((warning) => warning.kind)).toEqual(['other-server'])
    expect(asked).toEqual([])
    expect(gate.stats.reading()).toMatchObject({ scans: 1, clean: 1, blocked: 0 })
  })

  it('shows the sheet with the findings when something blocks, and Exclude tells the caller which files to drop', async () => {
    const { gate, asked } = setup()
    const verdict = await gate.checkBeforePublish('site:https://a.example', CID, { origin: 'https://a.example' })
    expect(asked).toHaveLength(1)
    expect(asked[0]?.detail).toContain('src/config.js (line 1)')
    expect(asked[0]?.detail).toContain('img/team.jpg')
    expect(asked[0]?.origin).toBe('https://a.example')
    expect(verdict).toMatchObject({ ok: false, answer: 'exclude', exclude: ['img/team.jpg', 'src/config.js'] })
  })

  it('lets a CID through on Publish anyway, and remembers it for that caller and that CID alone', async () => {
    const { gate, asked, answer, pins } = setup()
    answer.current = { response: PUBLISH_ANYWAY, clicked: true }
    const first = await gate.checkBeforePublish('site:https://a.example', CID)
    expect(first).toMatchObject({ ok: true, via: 'answered' })
    expect(asked).toHaveLength(1)
    const again = await gate.checkBeforePublish('site:https://a.example', CID)
    expect(again).toEqual(first)
    expect(asked).toHaveLength(1)
    // Another caller is asked, since its answer is its own; so is any other CID.
    pins.push(OTHER)
    await gate.checkBeforePublish('site:https://b.example', CID)
    expect(asked).toHaveLength(2)
    await gate.checkBeforePublish('site:https://a.example', OTHER)
    expect(asked).toHaveLength(3)
    expect(gate.stats.reading().answers).toMatchObject({ publish: 3, remembered: 1 })
  })

  it('asks again after a Delete of the caller\'s site retired its partitions, and does not while the count is the one the answer was given at', async () => {
    let retirements = 0
    const { gate, asked, answer } = setup(SITE, { retirementsOf: () => retirements })
    answer.current = { response: PUBLISH_ANYWAY, clicked: true }
    await gate.checkBeforePublish('site:https://a.example', CID)
    await gate.checkBeforePublish('site:https://a.example', CID)
    expect(asked).toHaveLength(1)
    retirements = 3
    await gate.checkBeforePublish('site:https://a.example', CID)
    expect(asked).toHaveLength(2)
    await gate.checkBeforePublish('site:https://a.example', CID)
    expect(asked).toHaveLength(2)
  })

  it('keeps the answer of a caller whose count did not change when another caller\'s did', async () => {
    const counts = new Map<string, number>()
    const { gate, asked, answer } = setup(SITE, { retirementsOf: (caller) => counts.get(caller) ?? 0 })
    answer.current = { response: PUBLISH_ANYWAY, clicked: true }
    await gate.checkBeforePublish('site:https://a.example', CID)
    await gate.checkBeforePublish('site:https://b.example', CID)
    expect(asked).toHaveLength(2)
    counts.set('site:https://a.example', 1)
    await gate.checkBeforePublish('site:https://b.example', CID)
    expect(asked).toHaveLength(2)
    await gate.checkBeforePublish('site:https://a.example', CID)
    expect(asked).toHaveLength(3)
  })

  it('asks again after the book was cleared, as cached data being cleared does', async () => {
    const { gate, asked, answer } = setup()
    answer.current = { response: PUBLISH_ANYWAY, clicked: true }
    await gate.checkBeforePublish('site:https://a.example', CID)
    gate.answers.clear()
    await gate.checkBeforePublish('site:https://a.example', CID)
    expect(asked).toHaveLength(2)
  })

  it('tells the caller the findings and publishes nothing on Ask the agent, and does not ask again for the same CID', async () => {
    const { gate, asked, answer } = setup()
    answer.current = { response: ASK_THE_AGENT, clicked: true }
    const verdict = await gate.checkBeforePublish('site:https://a.example', CID)
    expect(verdict).toMatchObject({ ok: false, answer: 'ask-agent' })
    expect(!verdict.ok && 'findings' in verdict && verdict.findings.map((finding) => finding.kind).sort()).toEqual(['location', 'secret'])
    await gate.checkBeforePublish('site:https://a.example', CID)
    expect(asked).toHaveLength(1)
  })

  it('treats a sheet closed without an answer as no answer: nothing is published or remembered', async () => {
    const { gate, asked, answer } = setup()
    answer.current = { response: ASK_THE_AGENT }
    const verdict = await gate.checkBeforePublish('site:https://a.example', CID)
    expect(verdict).toMatchObject({ ok: false, answer: 'dismissed' })
    expect(gate.answers.size).toBe(0)
    await gate.checkBeforePublish('site:https://a.example', CID)
    expect(asked).toHaveLength(2)
  })

  it('asks once when the same CID is checked twice at the same time', async () => {
    const { gate, asked } = setup()
    const [one, two] = await Promise.all([gate.checkBeforePublish('site:https://a.example', CID), gate.checkBeforePublish('site:https://a.example', CID)])
    expect(one).toEqual(two)
    expect(asked).toHaveLength(1)
  })

  it('does not scan a CID the caller does not keep, and does not read a byte of it', async () => {
    const { gate, asked, pins } = setup()
    pins.length = 0
    const verdict = await gate.checkBeforePublish('site:https://a.example', CID)
    expect(verdict).toEqual({ ok: false, answer: 'unscanned', reason: 'not-kept' })
    expect(asked).toEqual([])
    expect(gate.stats.reading().scans).toBe(0)
  })

  it('refuses text that is not a CID, and says unavailable when the node does not list the pins', async () => {
    const { gate } = setup()
    expect(await gate.checkBeforePublish('site:https://a.example', 'not a cid')).toEqual({ ok: false, answer: 'unscanned', reason: 'invalid' })
    const down = setup(SITE, { verifier: { verifierIpfsGet: vi.fn(), verifierIpfsFolder: vi.fn(), verifierIpfsPins: async () => { throw new Error('down') } } })
    expect(await down.gate.checkBeforePublish('site:https://a.example', CID)).toEqual({ ok: false, answer: 'unscanned', reason: 'unavailable' })
  })

  it('does not pass a CID the scan stopped short of: a bound is a blocking finding that asks', async () => {
    const big = new Uint8Array(5 * 1024 * 1024)
    const { gate, asked } = setup({ 'movie.js': big })
    const verdict = await gate.checkBeforePublish('site:https://a.example', CID)
    expect(asked).toHaveLength(1)
    expect(verdict).toMatchObject({ ok: false, answer: 'exclude', exclude: ['movie.js'] })
  })

  it('reports counts and fixed words only: no path, content id or match reaches the log', async () => {
    const { gate, lines } = setup()
    await gate.checkBeforePublish('site:https://a.example', CID)
    const log = lines.join('\n')
    expect(log).toContain('[publish-scan] scanned 4 files')
    expect(log).toContain('[publish-scan] answer: exclude')
    for (const forbidden of [CID, 'src/config.js', 'team.jpg', FAKE_SECRETS['github'] ?? '?']) expect(log).not.toContain(forbidden)
    const reading = JSON.stringify(gate.stats.reading())
    for (const forbidden of [CID, 'src/config.js', 'team.jpg']) expect(reading).not.toContain(forbidden)
  })

  it('is cancelled with the caller: no sheet opens', async () => {
    const controller = new AbortController()
    controller.abort()
    const { gate, asked } = setup()
    const verdict = await gate.checkBeforePublish('site:https://a.example', CID, { signal: controller.signal })
    expect(verdict).toEqual({ ok: false, answer: 'unscanned', reason: 'cancelled' })
    expect(asked).toEqual([])
  })

  it('names XMP-only photos as findings that ask', async () => {
    const { gate, asked } = setup({ 'a.jpg': jpegOf({ xmp: XMP_PACKET }) })
    await gate.checkBeforePublish('site:https://a.example', CID)
    expect(asked).toHaveLength(1)
  })
})
