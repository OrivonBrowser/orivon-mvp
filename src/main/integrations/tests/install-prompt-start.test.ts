import { describe, expect, it } from 'vitest'
import { SECTIONS } from '../../../standards/floors.js'
import type { Section } from '../../../standards/floors.js'
import type { Integration } from '../../../contracts/index.js'
import type { SofteningAnswer } from '../../consent/score-softening.js'
import type { QuestionResult } from '../../shell/question/question-spec.js'
import { ADD_TO_BROWSER, READS_START_ON_WORDS, describeInstall, readInstallAnswer, walletAndWebOf } from '../install-prompt.js'
import type { PromptItem } from '../install-prompt.js'
import { onlyReads, plannedUses } from '../planned-uses.js'
import type { PlannedGroup, PlannedUse, UseReach } from '../planned-uses.js'
import { standardsWith, withUses } from './plan-support.js'

const REACHES: readonly UseReach[] = ['free', 'sends', 'writes', 'unclassified']
const group = (section: Section, reach: UseReach, id = `${section}-${reach}`): PlannedGroup => ({ id, words: `words of ${id}`, risk: 4, section, reach })

/** The sections whose groups write, share, reach an Account, spend or answer for an address scheme: the ones the core asks a plan card and a confirmation of for an AI agent. */
const CHANGES: ReadonlySet<Section> = new Set<Section>(['write', 'account', 'payments', 'resource-sharing', 'protocol'])

describe('which groups only read', () => {
  for (const section of SECTIONS) {
    for (const reach of REACHES) {
      const expected = !CHANGES.has(section) && (reach === 'free' || reach === 'sends')
      it(`${section} with reach ${reach} ${expected ? 'only reads' : 'does not only read'}`, () => {
        expect(onlyReads(group(section, reach))).toBe(expected)
      })
    }
  }
})

const use = (code: string, optional: boolean, groups: readonly PlannedGroup[]): PlannedUse =>
  ({ code, optional, why: 'for the test', defined: true, official: true, reachesKeys: false, groups, flags: [], answeredBy: [] })

const MODEL = use('MODEL_0_1', false, [group('read', 'sends', 'respond')])
const FILES = use('FILES_0_1', true, [group('read', 'sends', 'read'), group('write', 'writes', 'store'), group('write', 'writes', 'publish')])
const NAMES = use('NAMES_0_1', true, [group('name-resolution', 'sends', 'resolve'), group('account', 'free', 'manage')])
const PAYING = use('PAYING_0_1', true, [group('payments', 'free', 'pay'), group('resource-sharing', 'free', 'share'), group('score', 'free', 'score'), group('read', 'unclassified', 'odd')])

const agent = (over: Partial<PromptItem> = {}): PromptItem =>
  ({ id: 'builtin:test', name: 'Test agent', type: 'ai-agent', grants: [{ id: 'ai-agent', risk: 8, words: 'Acts for you', optional: false }], uses: [MODEL, FILES, NAMES, PAYING], titles: {}, conformance: undefined, ...over })

const question = (item: PromptItem) => describeInstall({ origin: 'https://agent.example', score: { level: undefined, badge: undefined }, items: [item] })

/** The rows of the question by the group they stand for, each with whether its switch starts on. */
function starts (item: PromptItem): Record<string, boolean | 'fixed'> {
  const content = question(item)
  return Object.fromEntries(content.rows.flatMap((row, at) => {
    const choice = content.question.choices?.[at]
    return row.kind === 'use' && row.group !== undefined ? [[`${row.use.code}.${row.group.id}`, choice?.fixed === true ? 'fixed' as const : choice?.on === true]] : []
  }))
}

describe('which rows of an item that starts with only its reads on start on', () => {
  const item = agent({ readsStartOn: true })

  it('keeps a required row fixed, a read ticked (a read that can send what it saw out too), and every other optional row unticked', () => {
    expect(starts(item)).toEqual({
      'MODEL_0_1.respond': 'fixed',
      'FILES_0_1.read': true,
      'FILES_0_1.store': false,
      'FILES_0_1.publish': false,
      'NAMES_0_1.resolve': true,
      'NAMES_0_1.manage': false,
      'PAYING_0_1.pay': false,
      'PAYING_0_1.share': false,
      'PAYING_0_1.score': true,
      'PAYING_0_1.odd': false
    })
  })

  it('starts every optional row on when the item does not ask for it, as the install of any type but an AI agent does', () => {
    expect(starts(agent())).toEqual({
      'MODEL_0_1.respond': 'fixed',
      'FILES_0_1.read': true,
      'FILES_0_1.store': true,
      'FILES_0_1.publish': true,
      'NAMES_0_1.resolve': true,
      'NAMES_0_1.manage': true,
      'PAYING_0_1.pay': true,
      'PAYING_0_1.share': true,
      'PAYING_0_1.score': true,
      'PAYING_0_1.odd': true
    })
  })

  it('starts a row for a standard this browser does not describe off, as it is not known to only read', () => {
    const unknown: PlannedUse = { ...use('TRADE_0_1@site.example', true, []), defined: false }
    const content = question(agent({ readsStartOn: true, uses: [unknown] }))
    expect(content.question.choices?.find((choice) => choice.message.includes('TRADE_0_1@site.example'))).not.toHaveProperty('on')
    expect(question(agent({ uses: [unknown] })).question.choices?.find((choice) => choice.message.includes('TRADE_0_1@site.example'))).toHaveProperty('on', true)
  })

  const pressed = (item: PromptItem, chosen: (ids: readonly string[]) => readonly string[]): ReturnType<typeof readInstallAnswer> => {
    const content = question(item)
    const shown = (content.question.choices ?? []).filter((choice) => choice.on === true || choice.fixed === true).map((choice) => choice.id)
    const result: QuestionResult = { response: ADD_TO_BROWSER, checkboxChecked: false, clicked: true, chosen: chosen(shown) }
    return readInstallAnswer(content, result)
  }
  const groupsOf = (answer: ReturnType<typeof readInstallAnswer>): Record<string, readonly string[]> =>
    answer.accepted ? Object.fromEntries(answer.items[0]?.uses.map((granted) => [granted.code, granted.groups]) ?? []) : {}

  it('grants exactly the groups whose switches were on when Add to browser was pressed', () => {
    expect(groupsOf(pressed(item, (shown) => shown))).toEqual({ MODEL_0_1: ['respond'], FILES_0_1: ['read'], NAMES_0_1: ['resolve'], PAYING_0_1: ['score'] })
  })

  it('grants a group the person switched on, and drops one they switched off', () => {
    const content = question(item)
    const idOf = (code: string, id: string): string => `r${String(content.rows.findIndex((row) => row.kind === 'use' && row.use.code === code && row.group?.id === id))}`
    const answer = pressed(item, (shown) => [...shown.filter((entry) => entry !== idOf('FILES_0_1', 'read')), idOf('NAMES_0_1', 'manage'), idOf('FILES_0_1', 'store')])
    expect(groupsOf(answer)).toEqual({ MODEL_0_1: ['respond'], FILES_0_1: ['store'], NAMES_0_1: ['resolve', 'manage'], PAYING_0_1: ['score'] })
  })

  it('grants the required group alone when every optional switch was turned off', () => {
    expect(groupsOf(pressed(item, (shown) => shown.slice(0, 0)))).toEqual({ MODEL_0_1: ['respond'] })
  })
})

describe('the line that says which rows start off, and where to turn one on', () => {
  const READING = use('READING_0_1', true, [group('read', 'sends', 'read')])
  const said = (...items: PromptItem[]): boolean => describeInstall({ origin: 'https://agent.example', score: { level: undefined, badge: undefined }, items }).question.message.includes(READS_START_ON_WORDS)

  it('says that a row which changes something starts off, and that it is turned on in the agent\'s entry under Integrations in Settings', () => {
    expect(READS_START_ON_WORDS).toContain('starts off until you turn it on')
    expect(READS_START_ON_WORDS).toContain('Integrations in Settings')
    expect(question(agent({ readsStartOn: true })).question.message.endsWith(READS_START_ON_WORDS)).toBe(true)
  })

  it('is in the question of an AI agent a row of which starts off', () => {
    expect(said(agent({ readsStartOn: true }))).toBe(true)
  })

  it('is not in the question of an AI agent whose rows all start on, as no row starts off', () => {
    expect(said(agent({ readsStartOn: true, uses: [MODEL, READING] }))).toBe(false)
  })

  it('is not in the question of any other type, whose rows start on', () => {
    expect(said(agent())).toBe(false)
  })

  it('is not in a question that has an integration of another type among its agents, whose rows start on', () => {
    const other = agent({ id: 'builtin:other', name: 'Other', type: 'search', uses: [FILES] })
    expect(said(agent({ readsStartOn: true }), other)).toBe(false)
    expect(said(agent({ readsStartOn: true }), agent({ id: 'builtin:second', name: 'Second', readsStartOn: true }))).toBe(true)
  })
})

describe('the line that says an AI agent holds the wallet beside the web', () => {
  const LINE = 'can read the web and ask you to sign or pay: every payment and signature still needs your press.'
  const holding = (name: string, ...codes: string[]): PromptItem => {
    const uses = plannedUses(withUses<Integration>({ type: 'ai-agent', id: name, name, entry: 'index.html', panel: 'panel.html' }, ...codes), standardsWith())
    return agent({ id: name, name, uses, ...walletAndWebOf('ai-agent', uses) })
  }
  const facts = (score: SofteningAnswer, ...items: PromptItem[]): readonly string[] => describeInstall({ origin: 'https://agent.example', score, items }).question.facts ?? []
  const NONE: SofteningAnswer = { level: undefined, badge: undefined }

  it('is said of an agent that uses a code that reaches keys beside one that can send data out, before what the score says', () => {
    expect(facts(NONE, holding('Helper', 'ETH_0_1', 'WEB_FETCH_0_1'))[0]).toBe(`It ${LINE}`)
    expect(facts(NONE, holding('Helper', 'PAY_0_1@bisq.eth', 'IPFS_0_1'))[0]).toBe(`It ${LINE}`)
  })

  it('names the agent it is about among several', () => {
    expect(facts(NONE, holding('Helper', 'ETH_0_1', 'WEB_FETCH_0_1'), holding('Reader', 'WEB_FETCH_0_1')).filter((fact) => fact.includes(LINE))).toEqual([`Helper ${LINE}`])
  })

  it('stands under a warning of a score provider, and is still one of the lines the panel keeps', () => {
    const warned = facts({ level: undefined, badge: { level: 2, by: 'Attila' }, warnings: [{ by: 'Kann', kind: 'phishing' }] }, holding('Helper', 'ETH_0_1', 'WEB_FETCH_0_1'))
    expect(warned.indexOf(`It ${LINE}`)).toBe(1)
  })

  it('is not said of an agent with only one of the two, nor of any other type', () => {
    for (const codes of [['ETH_0_1'], ['WEB_FETCH_0_1', 'IPFS_0_1'], []]) expect(facts(NONE, holding('Helper', ...codes)).some((fact) => fact.includes(LINE))).toBe(false)
    const uses = plannedUses(withUses<Integration>({ type: 'dashboard', id: 'd', name: 'D' } as Integration, 'ETH_0_1', 'WEB_FETCH_0_1'), standardsWith())
    expect(walletAndWebOf('dashboard', uses)).toEqual({})
  })
})
