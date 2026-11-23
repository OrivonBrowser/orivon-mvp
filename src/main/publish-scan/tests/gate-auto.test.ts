// What the check before publishing does for an AI agent the person put in Auto when it found something: no sheet is drawn, the findings go back to the agent as
// Ask the agent does, nothing is published, and nothing is kept, so the same folder asks in Manual. It never answers Publish anyway. A folder that holds
// nothing that blocks needs no answer and the mode is not asked; in every other mode, and for a site, the sheet is asked as ever.
import { describe, expect, it } from 'vitest'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { AGENT, ASKING_MODES, modeFake } from '../../agent-floor/tests/mode-fake.test-helpers.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'
import { createPublishGate } from '../gate.js'
import { EXCLUDE_FILES } from '../sheet.js'
import { FAKE_SECRETS, memorySource } from './fixtures.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SITE = 'site:https://a.example'
const WITH_SECRET = { 'index.html': '<h1>hi</h1>', 'src/config.js': `const key = "${FAKE_SECRETS['github'] ?? ''}"` }
const CLEAN = { 'index.html': '<h1>hi</h1>', 'a.txt': 'plain' }

function rig (mode: Parameters<typeof modeFake>[0], files: Parameters<typeof memorySource>[0] = WITH_SECRET) {
  const source = memorySource(files)
  const asked: QuestionSpec[] = []
  const fake = modeFake(mode)
  const signal = new AbortController().signal
  const gate = createPublishGate({
    verifier: {
      verifierIpfsPins: async () => ({ ok: true, pins: [{ cid: CID }] }) as HostReplies['ipfs-pins'],
      verifierIpfsFolder: async (_p, _c, path) => {
        const reply = await source.folder(path ?? '', signal)
        return (reply.ok ? { ok: true, kind: reply.kind, entries: reply.entries, more: reply.more } : { ok: false, failure: 'not-found', reason: 'x' }) as HostReplies['ipfs-folder']
      },
      verifierIpfsGet: async (_p, _c, path) => {
        const reply = await source.file(path ?? '', signal)
        return (reply.ok ? { ok: true, bytes: reply.bytes } : { ok: false, failure: 'not-found', reason: 'x' }) as HostReplies['ipfs-get']
      }
    },
    ask: async (_sender, spec) => { asked.push(spec); return { response: EXCLUDE_FILES, checkboxChecked: false, clicked: true } },
    log: () => {},
    answeredByMode: fake.answeredBy
  })
  return { gate, asked, fake }
}

describe('the check before publishing for an agent in Auto', () => {
  it('draws no sheet and hands the findings back to the agent, publishing nothing, under its word', async () => {
    const { gate, asked, fake } = rig('auto')
    const verdict = await gate.checkBeforePublish(AGENT, CID)
    expect(verdict).toMatchObject({ ok: false, answer: 'ask-agent' })
    expect(verdict.ok === false && verdict.answer === 'ask-agent' && verdict.findings.map((finding) => finding.kind)).toEqual(['secret'])
    expect(asked).toEqual([])
    expect(fake.asked).toEqual([{ caller: AGENT, question: 'scan-to-agent' }])
  })

  it('never answers Publish anyway, however many times it is asked', async () => {
    const { gate } = rig('auto')
    for (let times = 0; times < 3; times += 1) expect(await gate.checkBeforePublish(AGENT, CID)).toMatchObject({ ok: false, answer: 'ask-agent' })
  })

  it('keeps nothing of the answer, and says no person answered: the same folder asks in Manual', async () => {
    const { gate, asked, fake } = rig('auto')
    await gate.checkBeforePublish(AGENT, CID)
    expect(gate.answers.recall(AGENT, CID, 0)).toBeUndefined()
    expect(gate.stats.reading().answers).toEqual({ publish: 0, exclude: 0, 'ask-agent': 0, dismissed: 0, remembered: 0 })
    fake.mode = 'manual'
    expect(await gate.checkBeforePublish(AGENT, CID)).toMatchObject({ ok: false, answer: 'exclude' })
    expect(asked).toHaveLength(1)
  })

  it('does not ask the mode when nothing blocks, because no sheet would be drawn', async () => {
    const { gate, asked, fake } = rig('auto', CLEAN)
    expect(await gate.checkBeforePublish(AGENT, CID)).toMatchObject({ ok: true, via: 'clean' })
    expect(asked).toEqual([])
    expect(fake.asked).toEqual([])
  })
})

describe('the check before publishing where the mode does not answer it', () => {
  it.each(ASKING_MODES)('draws the sheet for an agent in %s', async (mode) => {
    const { gate, asked } = rig(mode)
    expect(await gate.checkBeforePublish(AGENT, CID)).toMatchObject({ ok: false, answer: 'exclude' })
    expect(asked).toHaveLength(1)
  })

  it('draws the sheet for a site, whichever mode an agent is in', async () => {
    const { gate, asked, fake } = rig('auto')
    expect(await gate.checkBeforePublish(SITE, CID)).toMatchObject({ ok: false, answer: 'exclude' })
    expect(asked).toHaveLength(1)
    expect(fake.asked).toEqual([{ caller: SITE, question: 'scan-to-agent' }])
  })
})
