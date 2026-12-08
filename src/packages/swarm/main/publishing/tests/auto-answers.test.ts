// What the two Swarm sheets do for an AI agent the person put in Auto: "Publish this site to Swarm?" and "Point this feed at something not uploaded here?" are not
// asked, the upload and the update go on after every other check, and nothing is kept of the answer, so Manual asks about the same folder and reference. In every other
// mode, and for a site, both are asked as ever.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENT, ASKING_MODES, modeFake } from '../../../../../main/agent-floor/tests/mode-fake.test-helpers.js'
import { createFakeKeyring } from '../../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../../main/standards/model-providers/credential-vault.js'
import { NOT_NOW, TARGET_TITLE, TITLE } from '../yes-sheet.js'
import { call, CID, kit, OTHER_CID, REFERENCE, SITE } from './kit.js'
import type { Kit } from './kit.js'

const TARGET = 'cd'.repeat(32)
let dir: string

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-swarm-auto-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

/** A publisher whose answers of the person's mode come from a fake, with a feed made for `caller`. */
async function rig (mode: Parameters<typeof modeFake>[0], caller = AGENT): Promise<Kit & { readonly fake: ReturnType<typeof modeFake> }> {
  const k = kit({ vault: createCredentialVault({ path: join(dir, 'swarm-feed-keys.json'), storage: createFakeKeyring() }) })
  const fake = modeFake(mode)
  k.answeredBy = fake.answeredBy
  await k.publisher.feedCreate(call({ caller }), 'site')
  return Object.assign(k, { fake })
}

const titles = (k: Kit): Array<string | undefined> => k.asked.map((spec) => spec.title)

describe('Publish this site to Swarm? for an agent in Auto', () => {
  it('is not asked, uploads after the check and the batch, and puts the question to the mode once, under its word', async () => {
    const k = await rig('auto')
    expect(await k.publisher.upload(call({ caller: AGENT }), CID)).toMatchObject({ verdict: 'ok', reference: REFERENCE })
    expect(k.asked).toHaveLength(0)
    expect(k.checked).toEqual([CID])
    expect(k.node.uploads).toHaveLength(1)
    expect(k.fake.asked).toEqual([{ caller: AGENT, question: 'swarm-publish' }])
  })

  it('keeps nothing of the answer: the same folder asks once the agent is in Manual', async () => {
    const k = await rig('auto')
    await k.publisher.upload(call({ caller: AGENT }), CID)
    expect(k.yes.size).toBe(0)
    k.fake.mode = 'manual'
    // A finished upload is answered from the record, so a different folder is the next question.
    k.kept.add(OTHER_CID)
    await k.publisher.upload(call({ caller: AGENT }), OTHER_CID)
    expect(titles(k)).toEqual([TITLE])
  })

  it('does not take the check\'s place: a folder the check holds back is not uploaded, and the mode is not asked', async () => {
    const k = await rig('auto')
    k.verdict = { ok: false, answer: 'ask-agent', findings: [{ kind: 'secret', severity: 'block', path: 'a.txt', reason: 'x', line: 1 }] }
    expect(await k.publisher.upload(call({ caller: AGENT }), CID)).toEqual({ verdict: 'ask-agent', kinds: ['secret'] })
    expect(k.node.uploads).toHaveLength(0)
    expect(k.fake.asked).toEqual([])
  })

  it('does not count a sheet that is switched off, because none would have been drawn', async () => {
    const k = await rig('auto')
    k.askBefore = false
    await k.publisher.upload(call({ caller: AGENT }), CID)
    expect(k.fake.asked).toEqual([])
  })
})

describe('Point this feed at something not uploaded here? for an agent in Auto', () => {
  it('is not asked, writes the update, and puts the question to the mode under its word', async () => {
    const k = await rig('auto')
    expect((await k.publisher.feedUpdate(call({ caller: AGENT }), 'site', TARGET)).index).toBe(0)
    expect(k.asked).toHaveLength(0)
    expect(k.node.updates).toHaveLength(1)
    expect(k.fake.asked).toEqual([{ caller: AGENT, question: 'swarm-feed' }])
  })

  it('keeps nothing of the answer: the same reference asks once the agent is in Manual', async () => {
    const k = await rig('auto')
    await k.publisher.feedUpdate(call({ caller: AGENT }), 'site', TARGET)
    expect(k.yes.size).toBe(0)
    k.fake.mode = 'manual'
    await k.publisher.feedUpdate(call({ caller: AGENT }), 'site', TARGET)
    expect(titles(k)).toEqual([TARGET_TITLE])
  })

  it('does not ask the mode about a reference the caller uploaded here, which no sheet is for', async () => {
    const k = await rig('auto')
    await k.feeds.noteUploaded(AGENT, TARGET)
    await k.publisher.feedUpdate(call({ caller: AGENT }), 'site', TARGET)
    expect(k.fake.asked).toEqual([])
  })
})

describe('both sheets where the mode does not answer them', () => {
  it.each(ASKING_MODES)('ask for an agent in %s, and Not now sends nothing', async (mode) => {
    const k = await rig(mode)
    k.answer = NOT_NOW
    expect(await k.publisher.upload(call({ caller: AGENT }), CID)).toEqual({ verdict: 'declined' })
    await expect(k.publisher.feedUpdate(call({ caller: AGENT }), 'site', TARGET)).rejects.toMatchObject({ code: 'denied' })
    expect(titles(k)).toEqual([TITLE, TARGET_TITLE])
    expect(k.node.uploads).toHaveLength(0)
    expect(k.node.updates).toHaveLength(0)
  })

  it('ask for a site, whichever mode an agent is in, and keep the yes they are given', async () => {
    const k = await rig('auto', SITE)
    await k.publisher.upload(call(), CID)
    await k.publisher.feedUpdate(call(), 'site', TARGET)
    expect(titles(k)).toEqual([TITLE, TARGET_TITLE])
    expect(k.fake.asked).toEqual([{ caller: SITE, question: 'swarm-publish' }, { caller: SITE, question: 'swarm-feed' }])
    expect(k.yes.size).toBe(2)
  })
})
