// What the sheet "Point this feed at something not uploaded here?" does for an AI agent the person put in Auto: it is not asked, the update goes on after every other check, and
// nothing is kept of the answer, so Manual asks about the same reference. In every other mode, and for a site, it is asked as ever. An upload has no sheet of the browser's own:
// the gate's yes answers for it, and Auto's answer to that is the gate's own (`src/main/standards/confirm-each-call/`).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENT, ASKING_MODES, modeFake } from '../../../../../main/agent-floor/tests/mode-fake.test-helpers.js'
import { createFakeKeyring } from '../../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../../main/standards/model-providers/credential-vault.js'
import { NOT_NOW, TARGET_TITLE } from '../yes-sheet.js'
import { call, kit, SITE } from './kit.js'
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

describe('the sheet where the mode does not answer it', () => {
  it.each(ASKING_MODES)('is asked for an agent in %s, and Not now sends nothing', async (mode) => {
    const k = await rig(mode)
    k.answer = NOT_NOW
    await expect(k.publisher.feedUpdate(call({ caller: AGENT }), 'site', TARGET)).rejects.toMatchObject({ code: 'denied' })
    expect(titles(k)).toEqual([TARGET_TITLE])
    expect(k.node.updates).toHaveLength(0)
  })

  it('is asked for a site, whichever mode an agent is in, and the yes it is given is kept', async () => {
    const k = await rig('auto', SITE)
    await k.publisher.feedUpdate(call(), 'site', TARGET)
    expect(titles(k)).toEqual([TARGET_TITLE])
    expect(k.fake.asked).toEqual([{ caller: SITE, question: 'swarm-feed' }])
    expect(k.yes.size).toBe(1)
  })
})
