import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BudgetRow } from '../../../../main/standards/budget-rows.js'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { DetailUse, DetailUseGroup, EntryDetail, PageContext } from '../types.js'
import { limitHasRow, useRows } from '../views/sections/use-groups.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what the rows of a code draw.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const ID = 'https://assistant.example#assistant'
const CODE = 'TOKENS_0_1@tokens.eth'
const group = (id: string, extra: Partial<DetailUseGroup> = {}): DetailUseGroup =>
  ({ id, words: `Words of ${id}`, rowWords: `Tokens (${id})`, risk: 'low', required: false, on: false, switchable: true, ...extra })
const use = (groups: readonly DetailUseGroup[] | undefined, extra: Partial<DetailUse> = {}): DetailUse =>
  ({ code: CODE, title: 'Tokens', icon: 'code-network', words: 'Tokens (spend)', optional: true, options: [], changeable: false, ...(groups === undefined ? {} : { groups }), ...extra })
const entryOf = (uses: readonly DetailUse[], budgets: readonly BudgetRow[] = []): EntryDetail => ({ id: ID, uses, budgets }) as unknown as EntryDetail
const LIMIT: BudgetRow = { code: CODE, group: 'spend', words: 'Tokens (spend)', unit: 'tokens', budget: 100, used: 4, refused: 0, usage: '4 of 100 tokens used today', after: 'tokens a day', min: 1, max: 1000 }

interface Sent { readonly type: string, readonly body: object }
const contextOf = (sent: Sent[] = []): PageContext => ({
  announce: () => {},
  say: () => {},
  refresh: () => {},
  request: async (type: string, body?: object) => { sent.push({ type, body: body ?? {} }); return { ok: true } }
}) as unknown as PageContext

const draw = (uses: DetailUse, canSwitch = true, sent: Sent[] = [], budgets: readonly BudgetRow[] = []): FakeNode[] =>
  useRows(entryOf([uses], budgets), uses, contextOf(sent), canSwitch) as unknown as FakeNode[]
const switchOf = (row: FakeNode): FakeNode | null => row.querySelector('.switch')
const chipsOf = (row: FakeNode): string[] => row.querySelector('.use-head')?.kids.slice(1).map((chip) => chip.textContent) ?? []

describe('the rows of a code in an integration\'s entry', () => {
  it('draws one row for each group in the words the popup gives a site\'s row of it, in the order main sent, with the code and who answers it under them', () => {
    const rows = draw(use([group('spend'), group('publish')], { answeredBy: 'Token service' }))
    expect(rows.map((row) => row.querySelector('.use-words')?.textContent)).toEqual(['Tokens (spend)', 'Tokens (publish)'])
    expect(rows.map((row) => row.querySelector('.use-meta')?.textContent)).toEqual([`${CODE} · Token service`, `${CODE} · Token service`])
    expect(rows.map((row) => row.dataset['group'])).toEqual(['spend', 'publish'])
  })

  it('keeps the module\'s own words for what the group lets it do, for the pointer to rest on', () => {
    const [row] = draw(use([group('spend')]))
    expect(row?.title).toBe('Words of spend')
  })

  it('says a risk only for a high or a severe group, and marks severe with a stop icon as well as its colour', () => {
    const rows = draw(use([group('a', { risk: 'low' }), group('b', { risk: 'medium' }), group('c', { risk: 'high' }), group('d', { risk: 'severe' })], { optional: false }))
    expect(rows.map((row) => row.querySelector('.risk-chip')?.textContent ?? null)).toEqual([null, null, 'High', 'Severe'])
    expect(rows[3]?.querySelector('.risk-chip')?.kids.length).toBeGreaterThan(1)
    expect(rows[2]?.querySelector('.risk-chip')?.kids.length).toBe(1)
  })

  it('wears an Optional chip on each row of a code the integration can do without, and none on a code it cannot', () => {
    expect(draw(use([group('spend')])).map(chipsOf)).toEqual([['Optional']])
    expect(draw(use([group('spend')], { optional: false })).map(chipsOf)).toEqual([[]])
  })

  it('draws a group the person may switch as a switch that says whether it is on, named as the popup names it', () => {
    const [spend, publish] = draw(use([group('spend', { on: true }), group('publish', { on: false })])).map(switchOf)
    expect(spend?.getAttribute('aria-checked')).toBe('true')
    expect(spend?.getAttribute('aria-label')).toBe(`Tokens (spend), ${CODE}`)
    expect(publish?.getAttribute('aria-checked')).toBe('false')
  })

  it('asks main for that group alone, with the state the person put the switch in', () => {
    const sent: Sent[] = []
    const rows = draw(use([group('spend', { on: true }), group('publish')]), true, sent)
    switchOf(rows[1] as FakeNode)?.fire('click')
    expect(sent).toEqual([{ type: 'setUseGroup', body: { id: ID, code: CODE, group: 'publish', on: true } }])
  })

  it('dims a row that is off, as the popup does', () => {
    const rows = draw(use([group('spend', { on: true }), group('publish', { on: false })]))
    expect(rows.map((row) => row.classes.has('off'))).toEqual([false, true])
  })

  it('draws a held group of a code whose standard is off as the popup does: dim, "Off in Standards" under it, and the switch still on to take the grant back', () => {
    const sent: Sent[] = []
    const rows = draw(use([group('spend', { on: true }), group('publish', { on: false })], { standardOff: true }), true, sent)
    expect(rows.map((row) => row.classes.has('off'))).toEqual([true, true])
    expect(rows.map((row) => row.querySelector('.use-standard-off')?.textContent ?? null)).toEqual(['Off in Standards', null])
    expect(rows.map((row) => switchOf(row)?.getAttribute('aria-label'))).toEqual([`Tokens (spend), ${CODE}, off in standards`, `Tokens (publish), ${CODE}`])
    const [held] = rows
    expect(switchOf(held as FakeNode)?.getAttribute('aria-checked')).toBe('true')
    switchOf(held as FakeNode)?.fire('click')
    expect(sent).toEqual([{ type: 'setUseGroup', body: { id: ID, code: CODE, group: 'spend', on: false } }])
  })

  it('keeps the reason for using the code and says the standard is off beside it, on the first row', () => {
    const [row] = draw(use([group('spend', { on: true })], { standardOff: true, why: 'It spends tokens for you.' }))
    expect(row?.querySelectorAll('.use-note').map((note) => note.textContent)).toEqual(['It spends tokens for you.', 'Off in Standards'])
  })

  it('marks a group of a required code the integration holds too, which has no switch to take it back', () => {
    const [row] = draw(use([group('read', { required: true, on: true, switchable: false })], { optional: false, standardOff: true }))
    expect(row?.classes.has('off')).toBe(true)
    expect(row?.querySelector('.use-standard-off')?.textContent).toBe('Off in Standards')
    expect(row?.querySelector('.grant-state')?.textContent).toBe('Required')
    expect(switchOf(row as FakeNode)).toBeNull()
  })

  it('marks the one row of a code that lists no group, and says nothing when the standard is on', () => {
    expect(draw(use(undefined, { words: 'Tokens', standardOff: true })).map((row) => [row.classes.has('off'), row.querySelector('.use-standard-off')?.textContent])).toEqual([[true, 'Off in Standards']])
    expect(draw(use(undefined, { words: 'Tokens' })).map((row) => [row.classes.has('off'), row.querySelector('.use-standard-off')])).toEqual([[false, null]])
  })

  it('draws a plain row for every group while the standard is on', () => {
    const rows = draw(use([group('spend', { on: true }), group('publish', { on: false })]))
    expect(rows.map((row) => row.querySelector('.use-standard-off'))).toEqual([null, null])
  })

  it('labels a group the integration cannot do without Required, with no switch', () => {
    const [row] = draw(use([group('read', { required: true, on: true, switchable: false })], { optional: false }))
    expect(switchOf(row as FakeNode)).toBeNull()
    expect(row?.querySelector('.grant-state')?.textContent).toBe('Required')
  })

  it('does not draw a switch for a group an integration of its kind could not be given: it is Off, and says why to a screen reader', () => {
    const [row] = draw(use([group('sign', { switchable: false })]))
    expect(switchOf(row as FakeNode)).toBeNull()
    const badge = row?.querySelector('.grant-state') as FakeNode
    expect(badge.textContent).toBe('Off')
    expect(badge.getAttribute('aria-label')).toBe('Tokens (sign) is off and cannot be turned on for this kind of integration')
  })

  it('says in the words of the rule that left a group off why it is Off, to a screen reader and on hover', () => {
    const words = 'A rule of this version refuses TOKENS_0_1@tokens.eth to a name resolution.'
    const [row] = draw(use([group('sign', { switchable: false, leftOff: words })]))
    expect(switchOf(row as FakeNode)).toBeNull()
    const badge = row?.querySelector('.grant-state') as FakeNode
    expect(badge.textContent).toBe('Off')
    expect(badge.getAttribute('aria-label')).toBe(`Tokens (sign) is off. ${words}`)
    expect(badge.getAttribute('title')).toBe(words)
  })

  it('draws a switch that is on even where the group could not be turned on again, so the person can take it away', () => {
    const [row] = draw(use([group('sign', { on: true, switchable: true })]))
    expect(switchOf(row as FakeNode)?.getAttribute('aria-checked')).toBe('true')
  })

  it('says on that switch, to a screen reader and on hover, that a rule left the group off and it cannot be given back once it is taken away', () => {
    const words = 'A rule of this version refuses TOKENS_0_1@tokens.eth to a name resolution.'
    const [row] = draw(use([group('sign', { on: true, switchable: true, leftOff: words })]))
    const toggle = switchOf(row as FakeNode)
    expect(toggle?.getAttribute('title')).toBe(`${words} Once it is off it cannot be turned on again.`)
    expect(toggle?.getAttribute('aria-label')).toContain(`${words} Once it is off it cannot be turned on again.`)
    const [plain] = draw(use([group('sign', { on: true, switchable: true })]))
    expect(switchOf(plain as FakeNode)?.getAttribute('title')).toBeNull()
  })

  it('draws no switch at all for an integration Orivon turned off, only what each group is now', () => {
    const rows = draw(use([group('spend', { on: true }), group('publish')]), false)
    expect(rows.map(switchOf)).toEqual([null, null])
    expect(rows.map((row) => row.querySelector('.grant-state')?.textContent)).toEqual(['On', 'Off'])
  })

  it('gives each switch its own focus key, so a redraw puts the focus back on the one the person used', () => {
    const keys = draw(use([group('spend'), group('publish')])).map((row) => switchOf(row)?.dataset['focus'])
    expect(keys).toEqual([`${ID}\n${CODE}:group:spend`, `${ID}\n${CODE}:group:publish`])
  })

  it('says why the integration uses the code once, under the first row of it', () => {
    const rows = draw(use([group('spend'), group('publish')], { why: 'It spends tokens for you.' }))
    expect(rows.map((row) => row.querySelector('.use-note')?.textContent ?? null)).toEqual(['It spends tokens for you.', null])
  })

  it('draws one row for a code that lists no group, labelled Required or Optional, since there is nothing to switch', () => {
    expect(draw(use(undefined, { words: 'Tokens' })).map((row) => [row.querySelector('.use-words')?.textContent, row.querySelector('.grant-state')?.textContent])).toEqual([['Tokens', 'Optional']])
    expect(draw(use([], { words: 'Tokens', optional: false })).map((row) => row.querySelector('.grant-state')?.textContent)).toEqual(['Required'])
  })
})

describe('the daily limit of a group', () => {
  it('stands under the row of its group, with the day\'s use and the box, and not under another', () => {
    const rows = draw(use([group('spend', { on: true }), group('publish')]), true, [], [LIMIT])
    expect(rows.map((row) => row.querySelector('.use-budget') !== null)).toEqual([true, false])
    expect(rows[0]?.querySelector('.budget-use')?.textContent).toBe('4 of 100 tokens used today')
  })

  it('is not drawn for an integration Orivon turned off', () => {
    expect(draw(use([group('spend', { on: true })]), false, [], [LIMIT]).map((row) => row.querySelector('.use-budget'))).toEqual([null])
  })

  it('leaves the limits of groups the integration answers rather than uses to the Daily limits list', () => {
    const entry = entryOf([use([group('spend')])])
    expect(limitHasRow(entry, LIMIT)).toBe(true)
    expect(limitHasRow(entry, { ...LIMIT, group: 'respond' })).toBe(false)
    expect(limitHasRow(entry, { ...LIMIT, code: 'LLM_0_1' })).toBe(false)
  })
})
