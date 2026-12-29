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

const READER: CodeFacts = { title: 'Web page reader', icon: 'code-network', learns: { read: 'the addresses of the pages you read' }, answeredBy: {}, sends: { read: 'Can send what it sees out through the addresses of web pages it reads' } }
const NET: CodeFacts = { title: 'Ethereum network', icon: 'code-network', learns: { read: 'the addresses you ask about' }, answeredBy: {} }
const facts: Record<string, CodeFacts> = { WEB_FETCH_0_1: READER, ETH_NET_0_1: NET }
const factsOf: FactsOf = (name) => facts[name]
const SOFTENING = { enabled: true, firstPriorityLevel4: false, anyWarning: false }
const ASKS_TO_READ = plan(code('WEB_FETCH_0_1', [group('read', 5)]))
const content = (p: CodeGrantPlan) => describeCodeGrant('shop.example', p, factsOf, SOFTENING)
const question = (p: CodeGrantPlan, website: boolean, softening: SofteningAnswer = { level: undefined, badge: undefined }) => normaliseSpec(codeGrantQuestion('shop.example', content(p), softening, [], undefined, false, website))

describe('warnsWebsite for the page reader', () => {
  it('is true for the read group of the page reader, with or without a profile on the code', () => {
    expect(warnsWebsite([{ code: 'WEB_FETCH_0_1', group: 'read' }])).toBe(true)
    expect(warnsWebsite([{ code: 'WEB_FETCH_0_1_TEXT', group: 'read' }])).toBe(true)
    expect(warnsWebsite([{ code: 'ETH_NET_0_1', group: 'read' }, { code: 'WEB_FETCH_0_1', group: 'read' }])).toBe(true)
  })

  it('is false for another code, another version, a code of another definer, a row with no group and a malformed code', () => {
    expect(warnsWebsite([{ code: 'ETH_NET_0_1', group: 'read' }])).toBe(false)
    expect(warnsWebsite([{ code: 'WEB_FETCH_0_1', group: 'models' }])).toBe(false)
    expect(warnsWebsite([{ code: 'WEB_FETCH_0_1', group: undefined }])).toBe(false)
    expect(warnsWebsite([{ code: 'WEB_FETCH_0_1@maker.example', group: 'read' }])).toBe(false)
    expect(warnsWebsite([{ code: 'WEB_FETCH_0_2', group: 'read' }])).toBe(false)
    expect(warnsWebsite([{ code: 'not a code', group: 'read' }])).toBe(false)
    expect(warnsWebsite([])).toBe(false)
  })
})

describe('websiteWarningDetail', () => {
  it('says what a website\'s code is, then what the page can do with the page reader, once', () => {
    const detail = websiteWarningDetail([{ code: 'WEB_FETCH_0_1', group: 'read' }, { code: 'WEB_FETCH_0_1_TEXT', group: 'read' }])
    expect(detail.startsWith(WEBSITE_CODE_LINE)).toBe(true)
    expect(detail).toContain('whatever its server sends')
    expect(detail).toContain('other websites\' pages through this computer')
    expect(detail.match(/through this computer/g)).toHaveLength(1)
  })

  it('says nothing about a row that is not warned about', () => {
    expect(websiteWarningDetail([{ code: 'ETH_NET_0_1', group: 'read' }])).toBe('')
  })

  it('says nothing that vouches for what a Web3site does', () => {
    for (const words of [WEBSITE_WARNING_LEAD, websiteWarningDetail([{ code: 'WEB_FETCH_0_1', group: 'read' }]), WEBSITE_WARNING_NOTE]) expect(words).not.toMatch(/\b(safe|trusted|trustworthy|audited|reviewed|vetted|secure)\b/i)
  })
})

describe('the question a website\'s page read raises', () => {
  it('is drawn in the warning style, with the words about a website and a second press on both granting buttons', () => {
    const spec = question(ASKS_TO_READ, true)
    expect(spec.warning).toBe(true)
    expect(spec.message.startsWith(WEBSITE_WARNING_LEAD)).toBe(true)
    expect(spec.detail).toBe(websiteWarningDetail([{ code: 'WEB_FETCH_0_1', group: 'read' }]))
    expect(spec.buttons).toEqual(['Not now', 'Only this time', 'Allow on this site'])
    expect(spec.doublePress).toEqual([ONLY_THIS_TIME, ALLOW_ON_THIS_SITE])
    expect(spec.doublePressNote).toBe(WEBSITE_WARNING_NOTE)
    expect(liveDoublePress(spec, undefined)).toEqual([ONLY_THIS_TIME, ALLOW_ON_THIS_SITE])
  })

  it('keeps the row, with the line that the group can send what it sees out, as a Web3site\'s question has it', () => {
    const website = question(ASKS_TO_READ, true)
    const web3site = question(ASKS_TO_READ, false)
    expect(website.choices).toEqual(web3site.choices)
    expect(website.choices?.[0]?.detail).toMatch(/^Can send what it sees out through the addresses of web pages it reads/)
    expect(website.title).toBe(web3site.title)
    expect(website.message).toBe(`${WEBSITE_WARNING_LEAD} ${web3site.message}`)
  })

  it('keeps the provider\'s warning about the asker and its badge as they are', () => {
    const softening: SofteningAnswer = { level: undefined, badge: { level: 1, by: 'Attila' }, warnings: [{ by: 'Kann', kind: 'malware' }] }
    const website = question(ASKS_TO_READ, true, softening)
    const web3site = question(ASKS_TO_READ, false, softening)
    expect(website.facts).toEqual(web3site.facts)
    expect(website.badge).toEqual(web3site.badge)
  })

  it('is exactly the question a Web3site gets when the asker is not a website, with no warning and no fixed second press', () => {
    const web3site = question(ASKS_TO_READ, false)
    expect(web3site).not.toHaveProperty('warning')
    expect(web3site.detail).toBeUndefined()
    expect(web3site.doublePress).toBeUndefined()
    expect(web3site.doublePressNote).toBeUndefined()
    expect(web3site).toEqual(normaliseSpec(codeGrantQuestion('shop.example', content(ASKS_TO_READ), { level: undefined, badge: undefined }, [])))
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
    const spec = normaliseSpec(codeGrantQuestion('shop.example', content(ASKS_TO_READ), { level: undefined, badge: undefined }, ['uBlock'], undefined, false, true))
    expect(spec.detail?.startsWith(websiteWarningDetail([{ code: 'WEB_FETCH_0_1', group: 'read' }]))).toBe(true)
    expect(spec.detail).toContain('uBlock')
  })

  it('draws the second press on the buttons a this-time-only question keeps', () => {
    const spec = normaliseSpec(codeGrantQuestion('shop.example', content(ASKS_TO_READ), { level: undefined, badge: undefined }, [], undefined, true, true))
    expect(spec.buttons).toEqual(['Not now', 'Only this time'])
    expect(spec.doublePress).toEqual([ONLY_THIS_TIME])
  })
})
