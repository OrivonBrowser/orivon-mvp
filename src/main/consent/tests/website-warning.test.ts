import { describe, expect, it } from 'vitest'
import type { CodeGrantPlan, PlanCode, PlanGroup } from '../../../broker/use-contracts.js'
import { codeGrantQuestion, describeCodeGrant, ALLOW_ON_THIS_SITE, ONLY_THIS_TIME } from '../code-grant-words.js'
import type { CodeFacts, FactsOf } from '../code-grant-words.js'
import type { SofteningAnswer } from '../score-softening.js'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { liveDoublePress } from '../../shell/question/question-rows.js'
import { WEBSITE_CODE_LINE, WEBSITE_WARNING_LEAD, WEBSITE_WARNING_NOTE, warnsWebsite, websiteWarningDetail } from '../website-warning.js'

const group = (id: string, risk: number, extra: Partial<PlanGroup> = {}): PlanGroup => ({ id, words: `words of ${id}`, risk, section: 'read', alreadyGranted: false, ...extra })
const code = (name: string, groups: PlanGroup[]): PlanCode => ({ code: name, known: true, groups, declined: false })
const plan = (...codes: PlanCode[]): CodeGrantPlan => ({ origin: 'https://shop.example', codes, unasked: true })

const MODEL: CodeFacts = { title: 'Your AI model', icon: 'code-network', learns: { respond: 'what you ask the model and what it answers' }, answeredBy: {} }
const NET: CodeFacts = { title: 'Ethereum network', icon: 'code-network', learns: { read: 'the addresses you ask about' }, answeredBy: {} }
const facts: Record<string, CodeFacts> = { LLM_0_1: MODEL, LLM_0_1_CHAT: MODEL, ETH_NET_0_1: NET }
const factsOf: FactsOf = (name) => facts[name]
const SOFTENING = { enabled: true, firstPriorityLevel4: false, anyWarning: false }
const ASKS_MODEL = plan(code('LLM_0_1', [group('respond', 5)]))
const WARNING_DETAIL = websiteWarningDetail([{ code: 'LLM_0_1', group: 'respond' }])
const content = (p: CodeGrantPlan) => describeCodeGrant('shop.example', p, factsOf, SOFTENING)
const question = (p: CodeGrantPlan, website: boolean, softening: SofteningAnswer = { level: undefined, badge: undefined }) => normaliseSpec(codeGrantQuestion('shop.example', content(p), softening, [], undefined, false, website))

describe('warnsWebsite', () => {
  it('is true for the model\'s respond group, with or without a profile on the code', () => {
    expect(warnsWebsite([{ code: 'LLM_0_1', group: 'respond' }])).toBe(true)
    expect(warnsWebsite([{ code: 'LLM_0_1_CHAT', group: 'respond' }])).toBe(true)
    expect(warnsWebsite([{ code: 'ETH_NET_0_1', group: 'read' }, { code: 'LLM_0_1', group: 'respond' }])).toBe(true)
  })

  it('is false for another group of the model, another code, a code of another definer, and a row with no group', () => {
    expect(warnsWebsite([{ code: 'LLM_0_1', group: 'models' }])).toBe(false)
    expect(warnsWebsite([{ code: 'LLM_0_1', group: undefined }])).toBe(false)
    expect(warnsWebsite([{ code: 'ETH_NET_0_1', group: 'respond' }])).toBe(false)
    expect(warnsWebsite([{ code: 'LLM_0_1@maker.example', group: 'respond' }])).toBe(false)
    expect(warnsWebsite([{ code: 'LLM_0_2', group: 'respond' }])).toBe(false)
    expect(warnsWebsite([{ code: 'not a code', group: 'respond' }])).toBe(false)
    expect(warnsWebsite([])).toBe(false)
  })
})

describe('websiteWarningDetail', () => {
  it('is empty when no row is warned about, and says each warned group\'s sentence once after the line about the code', () => {
    expect(websiteWarningDetail([])).toBe('')
    expect(websiteWarningDetail([{ code: 'ETH_NET_0_1', group: 'read' }])).toBe('')
    const twice = websiteWarningDetail([{ code: 'LLM_0_1', group: 'respond' }, { code: 'LLM_0_1_CHAT', group: 'respond' }])
    expect(twice).toBe(WARNING_DETAIL)
    expect(twice.split('\n')).toHaveLength(2)
  })

  it('says the line about the code once when a question asks for the model and the page reader together', () => {
    const both = websiteWarningDetail([{ code: 'LLM_0_1', group: 'respond' }, { code: 'WEB_FETCH_0_1', group: 'read' }])
    const lines = both.split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe(WEBSITE_CODE_LINE)
    expect(lines[1]).toContain('your AI model')
    expect(lines[2]).toContain('through this computer')
  })
})

describe('the question a website\'s model call raises', () => {
  it('is drawn in the warning style, with the words about a website and a second press on both granting buttons', () => {
    const spec = question(ASKS_MODEL, true)
    expect(spec.warning).toBe(true)
    expect(spec.message.startsWith(WEBSITE_WARNING_LEAD)).toBe(true)
    expect(spec.detail).toContain(WARNING_DETAIL)
    expect(spec.buttons).toEqual(['Not now', 'Only this time', 'Allow on this site'])
    expect(spec.doublePress).toEqual([ONLY_THIS_TIME, ALLOW_ON_THIS_SITE])
    expect(spec.doublePressNote).toBe(WEBSITE_WARNING_NOTE)
    expect(liveDoublePress(spec, undefined)).toEqual([ONLY_THIS_TIME, ALLOW_ON_THIS_SITE])
    expect(spec.guarded).toEqual(expect.arrayContaining([ONLY_THIS_TIME, ALLOW_ON_THIS_SITE]))
  })

  it('says it is an ordinary website, what a Web3site is held to, and what the page can do with the model', () => {
    expect(WEBSITE_WARNING_LEAD).toContain('ordinary website, not a Web3site')
    expect(WARNING_DETAIL.startsWith(WEBSITE_CODE_LINE)).toBe(true)
    expect(WARNING_DETAIL).toContain('A Web3site\'s code is fixed by its address and checked against it when it loads')
    expect(WARNING_DETAIL).toContain('whatever its server sends')
    expect(WARNING_DETAIL).toContain('anything it likes')
    expect(WARNING_DETAIL).toContain('your model\'s usage')
    expect(WARNING_DETAIL).toContain('up to the daily limit set above')
    expect(WARNING_DETAIL).not.toMatch(/limit below/)
  })

  it('says nothing that vouches for what a Web3site does', () => {
    for (const words of [WEBSITE_WARNING_LEAD, WARNING_DETAIL, WEBSITE_WARNING_NOTE]) expect(words).not.toMatch(/\b(safe|trusted|trustworthy|audited|reviewed|vetted|secure)\b/i)
    expect(WARNING_DETAIL).not.toContain('A Web3site\'s code is checked.')
  })

  it('keeps the provider\'s warning about the asker, its badge and the rows as they are', () => {
    const softening: SofteningAnswer = { level: undefined, badge: { level: 1, by: 'Attila' }, warnings: [{ by: 'Kann', kind: 'malware' }] }
    const website = question(ASKS_MODEL, true, softening)
    const web3site = question(ASKS_MODEL, false, softening)
    expect(website.facts).toEqual(web3site.facts)
    expect(website.badge).toEqual(web3site.badge)
    expect(website.choices).toEqual(web3site.choices)
    expect(website.title).toBe(web3site.title)
    expect(website.message).toBe(`${WEBSITE_WARNING_LEAD} ${web3site.message}`)
  })

  it('is exactly the question a Web3site gets when the asker is not a website, with no warning and no fixed second press', () => {
    const web3site = question(ASKS_MODEL, false)
    expect(web3site).not.toHaveProperty('warning')
    expect(web3site.detail).toBeUndefined()
    expect(web3site.doublePress).toBeUndefined()
    expect(web3site.doublePressNote).toBeUndefined()
    expect(web3site.buttons).toEqual(['Not now', 'Only this time', 'Allow on this site'])
    expect(question(ASKS_MODEL, false)).toEqual(normaliseSpec(codeGrantQuestion('shop.example', content(ASKS_MODEL), { level: undefined, badge: undefined }, [])))
  })

  it('does not touch the question a website raises for another code', () => {
    const other = plan(code('ETH_NET_0_1', [group('read', 2)]))
    const spec = question(other, true)
    expect(spec).not.toHaveProperty('warning')
    expect(spec.detail).toBeUndefined()
    expect(spec.doublePress).toBeUndefined()
    expect(spec).toEqual(question(other, false))
  })

  it('puts the website words first and keeps the lines that come after them', () => {
    const wallet = { lines: [], separateLabel: 'Separate' }
    const spec = normaliseSpec(codeGrantQuestion('shop.example', content(ASKS_MODEL), { level: undefined, badge: undefined }, ['uBlock'], wallet, false, true))
    expect(spec.detail?.startsWith(WARNING_DETAIL)).toBe(true)
    expect(spec.detail).toContain('uBlock')
  })

  it('draws the second press on the buttons a this-time-only wallet question keeps', () => {
    const spec = normaliseSpec(codeGrantQuestion('shop.example', content(ASKS_MODEL), { level: undefined, badge: undefined }, [], undefined, true, true))
    expect(spec.buttons).toEqual(['Not now', 'Only this time'])
    expect(spec.doublePress).toEqual([ONLY_THIS_TIME])
  })
})
