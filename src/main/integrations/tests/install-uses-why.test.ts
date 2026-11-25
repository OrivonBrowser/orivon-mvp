// The reason an integration gives for a code it uses is drawn in the install question and in the update question, under the row it explains,
// led by the integration's name and quoted, so it never reads as the browser's words. Whatever the browser asks itself has none.
import { afterEach, describe, expect, it } from 'vitest'
import { firstRunQuestion } from '../../builtin-agent/first-run.js'
import { describeInstall } from '../install-prompt.js'
import type { PromptItem } from '../install-prompt.js'
import { buildInstallPlan } from '../install-plan.js'
import type { PlannedUse } from '../planned-uses.js'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { standardsWith } from './plan-support.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
const start = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }

const READ = 'ETH_NET_0_1_READONLY'
const MANY = 'ETH_NET_0_1'
const OTHER = 'BTC_NET_0_1'
const READ_WHY = 'To read the balances you ask about.'
const MANY_WHY = 'To look up a name on the chain.'

/** The lines of a row's detail, the way the panel draws them. */
const linesOf = (detail: string | undefined): readonly string[] => (detail ?? '').split('\n')

describe('the install question', () => {
  it('draws the reason of a code under its row, last, quoted and led by the integration\'s name', async () => {
    const made = start({ site: { integrations: [scoreDeclaration({ uses: [{ code: READ, why: READ_WHY }] })] } })
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const row = made.asked[0]?.choices?.find((choice) => choice.message.startsWith('Ethereum network'))
    const lines = linesOf(row?.detail)
    expect(lines[0]).toBe(READ)
    expect(lines.at(-1)).toBe(`Site score says: "${READ_WHY}"`)
    expect(lines).toHaveLength(4)
  })

  it('draws it once, under the first row of a code that has several, and as it does for an optional one', async () => {
    const made = start({ site: { integrations: [scoreDeclaration({ uses: [{ code: MANY, optional: true, why: MANY_WHY }] })] } })
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const rows = (made.asked[0]?.choices ?? []).filter((choice) => choice.tag === MANY)
    expect(rows.length).toBeGreaterThan(1)
    expect(linesOf(rows[0]?.detail).at(-1)).toBe(`Site score says: "${MANY_WHY}"`)
    for (const later of rows.slice(1)) expect(later.detail).not.toContain('says:')
  })

  it('names each integration under its own rows when two of one site use the same code for different reasons', async () => {
    const made = start({ site: { integrations: [scoreDeclaration({ uses: [{ code: READ, why: READ_WHY }] }), searchDeclaration({ uses: [{ code: READ, why: 'To suggest an address.' }] })] } })
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const rows = (made.asked[0]?.choices ?? []).filter((choice) => choice.detail?.includes(READ) === true)
    expect(rows.map((row) => linesOf(row.detail))).toEqual([
      ['Site score', READ, expect.any(String), expect.any(String), `Site score says: "${READ_WHY}"`],
      ['Site search', READ, expect.any(String), expect.any(String), 'Site search says: "To suggest an address."']
    ])
  })

  it('shows markup as the characters it is, and draws the same text the Details page reads from the declaration', async () => {
    const markup = '<b>Reads</b> <img src=x onerror=alert(1)> & "more"'
    const made = start({ site: { integrations: [scoreDeclaration({ uses: [{ code: READ, why: markup }] })] } })
    const plan = await buildInstallPlan({ ...made.deps, skipRunnableGate: true }, { hintedUrl: ORIGIN })
    if (!plan.ok) throw new Error(plan.refusal.words)
    expect(plan.plan.items[0]?.uses[0]?.why).toBe(markup)
    expect(plan.plan.items[0]?.declaration.uses?.[0]?.why).toBe(markup)
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const row = made.asked[0]?.choices?.find((choice) => choice.message.startsWith('Ethereum network'))
    expect(linesOf(row?.detail).at(-1)).toBe(`Site score says: "${markup}"`)
  })

  it('draws a row with no reason as it always was', async () => {
    const made = start({ site: { integrations: [scoreDeclaration({ uses: [{ code: READ, why: READ_WHY }] })] } })
    const plan = await buildInstallPlan({ ...made.deps, skipRunnableGate: true }, { hintedUrl: ORIGIN })
    if (!plan.ok) throw new Error(plan.refusal.words)
    const item = plan.plan.items[0]
    if (item === undefined) throw new Error('no item')
    const bare: PromptItem = { id: item.id, name: item.declaration.name, type: item.declaration.type, grants: item.grants, uses: item.uses.map((use): PlannedUse => ({ ...use, why: '' })), titles: {}, conformance: undefined }
    const row = describeInstall({ origin: plan.plan.origin, score: plan.plan.score, items: [bare] }).question.choices?.find((choice) => choice.detail?.includes(READ) === true)
    expect(linesOf(row?.detail)).toHaveLength(3)
    expect(row?.detail).not.toContain('says:')
  })

  it('spells a character that draws as nothing, with the rest of the row', () => {
    const hidden: PlannedUse = { code: READ, optional: false, why: 'Reads‮ balances', defined: true, official: true, reachesKeys: false, groups: [{ id: 'read', words: 'Read balances', risk: 1, section: 'read', reach: 'free' }], flags: [], answeredBy: [] }
    const item: PromptItem = { id: `${ORIGIN}#score`, name: 'Site score', type: 'web3-score', grants: [], uses: [hidden], titles: {}, conformance: undefined }
    const row = normaliseSpec(describeInstall({ origin: ORIGIN, score: { level: undefined, badge: undefined }, items: [item] }).question).choices?.[0]
    expect(linesOf(row?.detail).at(-1)).not.toContain('‮')
    expect(linesOf(row?.detail).at(-1)).toMatch(/^Site score says: "Reads\\u\{202e\} balances"$/u)
  })
})

describe('the update question', () => {
  it('draws the reason of a code the new version uses, and of no code it already held', async () => {
    const made = start({ site: { integrations: [scoreDeclaration({ uses: [{ code: READ, why: READ_WHY }] })] } })
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    made.serve({ version: '2.0.0', integrations: [scoreDeclaration({ uses: [{ code: READ, why: 'Another way to say it.' }, { code: OTHER, why: 'To read the coin it also rates.' }] })] })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked).toHaveLength(1)
    const rows = made.asked[0]?.choices ?? []
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.detail?.includes(OTHER) === true)).toBe(true)
    expect(linesOf(rows[0]?.detail).at(-1)).toBe('Site score says: "To read the coin it also rates."')
    expect(JSON.stringify(rows)).not.toContain('Another way to say it.')
  })

  it('draws it for a code that was optional and is now required', async () => {
    const made = start({ site: { integrations: [scoreDeclaration({ uses: [{ code: READ, optional: true, why: READ_WHY }] })] } })
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    made.serve({ version: '2.0.0', integrations: [scoreDeclaration({ uses: [{ code: READ, why: 'It cannot work without it now.' }] })] })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(linesOf(made.asked[0]?.choices?.[0]?.detail).at(-1)).toBe('Site score says: "It cannot work without it now."')
  })
})

describe('what the browser asks itself', () => {
  it('draws no reason in the first question of the agent that comes with it', () => {
    const { question } = firstRunQuestion(standardsWith())
    expect((question.choices ?? []).length).toBeGreaterThan(0)
    expect(JSON.stringify(question.choices)).not.toContain('says:')
  })
})
