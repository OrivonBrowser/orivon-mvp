import { describe, expect, it } from 'vitest'
import type { CodeGrantPlan, PlanCode, PlanGroup } from '../../../broker/use-contracts.js'
import { codeGrantQuestion, describeCodeGrant, describeDeclaredCodes } from '../code-grant-words.js'
import type { AnswererLine, CodeFacts, FactsOf } from '../code-grant-words.js'
import { normaliseSpec } from '../../shell/question/question-spec.js'

const group = (id: string, risk: number, extra: Partial<PlanGroup> = {}): PlanGroup => ({ id, words: `words of ${id}`, risk, section: 'read', alreadyGranted: false, ...extra })
const code = (name: string, groups: PlanGroup[], extra: Partial<PlanCode> = {}): PlanCode => ({ code: name, known: groups.length > 0, groups, declined: false, ...extra })
const plan = (...codes: PlanCode[]): CodeGrantPlan => ({ origin: 'https://bisq.eth', codes, unasked: true })

const NET: CodeFacts = {
  title: 'Ethereum network',
  icon: 'code-network',
  learns: { read: 'the addresses and contracts this site asks about', broadcast: 'the transactions you send' },
  answeredBy: {
    read: { name: 'Helios', where: 'this computer', connection: { level: 2, by: 'Orivon' } },
    broadcast: { name: 'dRPC', where: 'a hosted service', connection: 'not rated' }
  }
}
const SCORE: CodeFacts = { title: 'Web3 Score', icon: 'code-score', learns: { read: 'the sites you ask about' }, answeredBy: { read: { name: 'Attila', where: 'the Web3 Score providers you have on', connection: { level: 3, by: 'Attila' } } } }
const STORAGE: CodeFacts = { title: 'IPFS', icon: 'code-storage', learns: { read: 'the content you ask for' }, answeredBy: {} }
const known: Record<string, CodeFacts> = { ETH_NET_0_1: NET, ETH_NET_0_1_READONLY: NET, WEB3_SCORE_0_1: SCORE, IPFS_0_1: STORAGE }
const factsOf: FactsOf = (name) => known[name]
const plain = { enabled: true, firstPriorityLevel4: false, anyWarning: false }
const level4 = { enabled: true, firstPriorityLevel4: true, anyWarning: false }
const describe_ = (p: CodeGrantPlan, facts = plain) => describeCodeGrant('bisq.eth', p, factsOf, facts)

describe('describeCodeGrant rows', () => {
  it('makes one row per code and group, each on, with its words, code and the level of its risk, the riskier first', () => {
    const content = describe_(plan(code('ETH_NET_0_1', [group('read', 2), group('broadcast', 4)])))
    expect(content.choices).toMatchObject([
      { id: 'r0', icon: 'code-network', message: 'words of broadcast', tag: 'ETH_NET_0_1', risk: 'medium', on: true },
      { id: 'r1', icon: 'code-network', message: 'words of read', tag: 'ETH_NET_0_1', risk: 'low', on: true }
    ])
    expect(content.rows).toEqual([{ code: 'ETH_NET_0_1', group: 'broadcast' }, { code: 'ETH_NET_0_1', group: 'read' }])
  })

  describe('the order of the rows', () => {
    // Each code words its groups differently: rows that say the same thing are one, and this test is about a list long enough to need its order.
    const lows = Array.from({ length: 8 }, (_, index) => code(`WEB3_SCORE_0_${String(index + 1)}`, [group('read', 2, { words: `read ${String(index)}` }), group('stats', 2, { words: `stats ${String(index)}` })]))
    const everyCode: FactsOf = () => NET
    const drawn = (p: CodeGrantPlan, facts = plain) => describeCodeGrant('bisq.eth', p, everyCode, facts)
    const asked = (...codes: PlanCode[]): string[] => drawn(plan(...codes)).choices.map((choice) => choice.message)

    it('puts the broadest row first however late the page asked for it, so it is never below the fold of the list', () => {
      const content = drawn(plan(...lows, code('ETH_NET_0_1', [group('sign', 8)])))
      expect(content.choices[0]).toMatchObject({ message: 'words of sign', risk: 'high' })
      expect(content.rows[0]).toEqual({ code: 'ETH_NET_0_1', group: 'sign' })
      expect(content.choices).toHaveLength(17)
    })

    it('goes severe, high, medium, low, and keeps the order asked among rows of one level', () => {
      expect(asked(code('A_0_1', [group('l1', 1), group('m1', 4)]), code('B_0_1', [group('h1', 8), group('l2', 1)]), code('C_0_1', [group('s1', 10), group('m2', 5), group('h2', 8)])))
        .toEqual(['words of s1', 'words of h1', 'words of h2', 'words of m1', 'words of m2', 'words of l1', 'words of l2'])
    })

    it('counts a code no module describes among the medium rows, where it stands in the order asked', () => {
      expect(asked(code('A_0_1', [group('l1', 1)]), code('XMR_0_1', []), code('B_0_1', [group('m1', 4)]))).toEqual(['Use XMR_0_1, a standard this browser does not describe', 'words of m1', 'words of l1'])
    })

    it('orders by the table\'s risk and not by the level the row is shown at, so a softened high row stays above the medium ones', () => {
      const content = drawn(plan(code('A_0_1', [group('m1', 4), group('h1', 8)])), level4)
      expect(content.choices.map((choice) => [choice.message, choice.risk])).toEqual([['words of h1', 'medium'], ['words of m1', 'medium']])
    })

    it('keeps each choice and its row in the same place', () => {
      const content = drawn(plan(code('ETH_NET_0_1', [group('read', 2), group('sign', 8), group('broadcast', 4)]), code('XMR_0_1', [])))
      expect(content.rows.map((row) => row.group ?? row.code)).toEqual(['sign', 'broadcast', 'XMR_0_1', 'read'])
      expect(content.choices.map((choice) => choice.id)).toEqual(['r0', 'r1', 'r2', 'r3'])
    })
  })

  it('names a row by position and never by the code, which may be 96 characters long', () => {
    const long = `TRADE_0_1@${'a'.repeat(60)}.eth`
    const content = describe_(plan(code(long, [])))
    expect(content.choices[0]?.id).toBe('r0')
    expect(content.choices[0]?.message).toContain(long)
  })

  it('says who answers, its integration level and who rated it, in the person\'s words', () => {
    const content = describe_(plan(code('ETH_NET_0_1', [group('read', 2), group('broadcast', 4)])))
    expect(content.choices[1]?.detail).toBe('Answered by Helios (this computer) · Integration L2 · Orivon\nWhat it learns: the addresses and contracts this site asks about')
    expect(content.choices[0]?.detail).toBe('Answered by dRPC (a hosted service) · Integration not rated\nWhat it learns: the transactions you send')
  })

  describe('a group that can send out what the site holds', () => {
    const SENDS = 'Can send what it sees out through the addresses of web pages it reads'
    const PAGES: CodeFacts = { title: 'Web page reading', icon: 'code-network', learns: { read: 'the address asked for' }, sends: { read: SENDS }, answeredBy: { read: { name: 'Orivon', where: 'this computer', connection: 'not rated' } } }
    const withPages: FactsOf = (name) => name === 'WEB_FETCH_0_1' ? PAGES : known[name]

    it('says so first in the detail of its row, before who answers it and what it learns, and keeps the words of the group as the row\'s', () => {
      const content = describeCodeGrant('bisq.eth', plan(code('WEB_FETCH_0_1', [group('read', 5)])), withPages, plain)
      expect(content.choices[0]).toMatchObject({ message: 'words of read', detail: `${SENDS}\nAnswered by Orivon (this computer) · Integration not rated\nWhat it learns: the address asked for` })
    })

    it('says so in the first-visit row of the group too, which is the same row switched off', () => {
      const [row] = describeDeclaredCodes(plan(code('WEB_FETCH_0_1', [group('read', 5)])), withPages, plain, 5)
      expect(row?.choice.detail).toBe(`${SENDS}\nAnswered by Orivon (this computer) · Integration not rated\nWhat it learns: the address asked for`)
    })

    it('says it for the group named and for no other row of the question', () => {
      const content = describeCodeGrant('bisq.eth', plan(code('WEB_FETCH_0_1', [group('read', 5)]), code('ETH_NET_0_1', [group('read', 2)])), withPages, plain)
      expect(content.choices.map((choice) => choice.detail?.includes('Can send'))).toEqual([true, false])
    })
  })

  it('says a provider can be chosen after allowing, when no provider is added yet', () => {
    const content = describe_(plan(code('IPFS_0_1', [group('read', 2)])))
    expect(content.choices[0]?.detail).toBe('No provider yet. You can choose one after allowing.\nWhat it learns: the content you ask for')
    expect(content.choices[0]?.icon).toBe('code-storage')
  })

  it('uses the icon of the module: the score and the network each their own', () => {
    const content = describe_(plan(code('WEB3_SCORE_0_1', [group('read', 2)]), code('ETH_NET_0_1_READONLY', [group('read', 2)])))
    expect(content.choices.map((choice) => choice.icon)).toEqual(['code-score', 'code-network'])
  })

  it('shows a code no module describes as a generic medium row that says nothing answers it, the same for every such code', () => {
    const content = describe_(plan(code('XMR_0_1', []), code('ZZZ_9_9', [])))
    expect(content.choices).toMatchObject([
      { message: 'Use XMR_0_1, a standard this browser does not describe', risk: 'medium', detail: 'Nothing answers it yet.', on: true },
      { message: 'Use ZZZ_9_9, a standard this browser does not describe', risk: 'medium', detail: 'Nothing answers it yet.', on: true }
    ])
    expect(content.rows).toEqual([{ code: 'XMR_0_1', group: undefined }, { code: 'ZZZ_9_9', group: undefined }])
  })

  describe('a code the asking site defines itself', () => {
    const OWN = 'QUOTE_0_1@bisq.eth'
    const defined = (name: string): boolean => name === OWN
    const own = (...codes: PlanCode[]) => describeCodeGrant('bisq.eth', plan(...codes), factsOf, plain, 'site', defined)

    it('says the site defines it, that the browser holds no definition so nothing answers it, and what to add', () => {
      const content = own(code(OWN, []))
      expect(content.choices).toMatchObject([{
        message: `Use ${OWN}, a standard bisq.eth defines`,
        detail: 'Your browser does not hold bisq.eth\'s definition of it, so nothing answers it yet.\nAdd the integrations bisq.eth brings to define and answer it: one that runs only for bisq.eth cannot.',
        risk: 'medium',
        tag: OWN,
        on: true
      }])
      expect(content.rows).toEqual([{ code: OWN, group: undefined }])
    })

    it('leaves the generic words to a code the site does not define, and to a question asked with no way to tell', () => {
      const other = describeCodeGrant('bisq.eth', plan(code('XMR_0_1@evil.eth', [])), factsOf, plain, 'site', defined)
      expect(other.choices[0]?.message).toBe('Use XMR_0_1@evil.eth, a standard this browser does not describe')
      const blind = describeCodeGrant('bisq.eth', plan(code(OWN, [])), factsOf, plain, 'site')
      expect(blind.choices[0]?.message).toBe(`Use ${OWN}, a standard this browser does not describe`)
      expect(blind.choices[0]?.detail).toBe('Nothing answers it yet.')
    })

    it('words a code the browser describes by its module as it always did, whoever defined it', () => {
      const described = describeCodeGrant('bisq.eth', plan(code('ETH_NET_0_1', [group('read', 2)])), factsOf, plain, 'site', () => true)
      expect(described.choices[0]?.message).toBe('words of read')
    })

    it('puts the code ahead of the words when it is too long to be a tag', () => {
      const long = 'A_VERY_LONG_STANDARD_NAME_FOR_A_SITE_0_1@a-long-site-name.eth'
      const content = describeCodeGrant('a-long-site-name.eth', plan(code(long, [])), factsOf, plain, 'site', (name) => name === long)
      expect(content.choices[0]?.detail?.startsWith(`${long}\nYour browser does not hold`)).toBe(true)
    })
  })

  it('treats a code the plan knows but the facts do not as an unknown one, not as a row with no words', () => {
    const content = describe_(plan(code('GONE_0_1', [group('read', 2)])))
    expect(content.choices).toHaveLength(1)
    expect(content.choices[0]?.message).toContain('a standard this browser does not describe')
  })

  it('leaves out a group the person switched off this visit, and a code whose groups are all granted or switched off', () => {
    const content = describe_(plan(
      code('ETH_NET_0_1', [group('read', 2, { alreadyGranted: true }), group('broadcast', 4, { declined: true })]),
      code('WEB3_SCORE_0_1', [group('read', 2, { declined: true })]),
      code('IPFS_0_1', [group('read', 2), group('stats', 2, { declined: true })])
    ))
    expect(content.rows).toEqual([{ code: 'IPFS_0_1', group: 'read' }])
  })

  it('leaves out a declined code, a group already granted, and a code with nothing left to ask', () => {
    const content = describe_(plan(
      code('ETH_NET_0_1', [group('read', 2, { alreadyGranted: true }), group('broadcast', 4)]),
      code('WEB3_SCORE_0_1', [group('read', 2)], { declined: true }),
      code('IPFS_0_1', [group('read', 2, { alreadyGranted: true })])
    ))
    expect(content.rows).toEqual([{ code: 'ETH_NET_0_1', group: 'broadcast' }])
  })
})

describe('describeCodeGrant for a code keyed by namespace', () => {
  const ENS = { name: "Orivon's ENS resolver", where: 'this computer', connection: { level: 2, by: 'Orivon' } } as const
  const ALT = { name: 'Alt names', where: 'this computer', connection: 'not rated' } as const
  const NOTE = "A name's ending picks who answers it, and a name system added later answers its own endings."
  const names = (answerers: readonly AnswererLine[]): CodeFacts =>
    ({ title: 'Names', icon: 'code-network', learns: { resolve: 'the names the site asks about' }, answeredBy: { resolve: answerers[0] === undefined ? undefined : ENS }, answerers: { resolve: answerers } })
  const detailOf = (facts: CodeFacts): string | undefined => describeCodeGrant('bisq.eth', plan(code('NAMES_0_1', [group('resolve', 2)])), () => facts, plain).choices[0]?.detail

  it('names each answerer with the endings it serves, in the router\'s order, then says that a name\'s ending picks it', () => {
    expect(detailOf(names([{ ...ENS, endings: ['.eth'] }, { ...ALT, endings: ['.alt'] }]))).toBe([
      "Answered by Orivon's ENS resolver (this computer) for .eth · Integration L2 · Orivon",
      'Answered by Alt names (this computer) for .alt · Integration not rated',
      NOTE,
      'What it learns: the names the site asks about'
    ].join('\n'))
  })

  it('says that only the first resolver of an ending answers, instead of the note about a later name system, for a group the router lets one provider answer', () => {
    const facts: CodeFacts = { ...names([{ ...ENS, endings: ['.eth'] }, { ...ALT, endings: ['.eth'] }]), firstAnswers: { resolve: true } }
    expect(detailOf(facts)).toBe([
      "Answered by Orivon's ENS resolver (this computer) for .eth · Integration L2 · Orivon",
      'Answered by Alt names (this computer) for .eth · Integration not rated',
      "A name's ending picks who answers it, and only the first resolver of an ending answers, even when it is down.",
      'What it learns: the names the site asks about'
    ].join('\n'))
  })

  it('says the same note when one resolver answers, because a resolver added later answers its own endings under the same allowance', () => {
    expect(detailOf(names([{ ...ENS, endings: ['.eth'] }]))).toBe(`Answered by Orivon's ENS resolver (this computer) for .eth · Integration L2 · Orivon\n${NOTE}\nWhat it learns: the names the site asks about`)
  })

  it('writes a resolver with no endings of its own as every ending, and "*" as every other one', () => {
    const lines = detailOf(names([{ ...ENS, endings: undefined }, { ...ALT, endings: ['.alt', '*'] }])) ?? ''
    expect(lines).toContain("Answered by Orivon's ENS resolver (this computer) for every ending · Integration L2 · Orivon")
    expect(lines).toContain('Answered by Alt names (this computer) for .alt and every other ending · Integration not rated')
  })

  it('says that nothing answers yet, with no note, when the group has no provider', () => {
    const facts: CodeFacts = { title: 'Names', icon: 'code-network', learns: { resolve: 'the names the site asks about' }, answeredBy: {} }
    expect(detailOf(facts)).toBe('No provider yet. You can choose one after allowing.\nWhat it learns: the names the site asks about')
  })

  it('draws a code that is not keyed by namespace as the one line it always was, whatever else the facts carry', () => {
    expect(describe_(plan(code('ETH_NET_0_1', [group('read', 2)]))).choices[0]?.detail).toBe('Answered by Helios (this computer) · Integration L2 · Orivon\nWhat it learns: the addresses and contracts this site asks about')
  })

  it('draws the same words in the first visit\'s rows', () => {
    const rows = describeDeclaredCodes(plan(code('NAMES_0_1', [group('resolve', 2)])), () => names([{ ...ENS, endings: ['.eth'] }, { ...ALT, endings: ['.alt'] }]), plain, 5)
    expect(rows[0]?.choice.detail).toContain("for .eth · Integration L2 · Orivon\nAnswered by Alt names (this computer) for .alt · Integration not rated\n" + NOTE)
  })
})

describe('describeCodeGrant levels', () => {
  const hot = plan(code('ETH_NET_0_1', [group('read', 2), group('broadcast', 8), group('wipe', 10)]))
  const hotFacts: CodeFacts = { ...NET, learns: { ...NET.learns, wipe: 'everything' }, answeredBy: {} }
  const hotFactsOf: FactsOf = () => hotFacts

  it('draws a risk from the table at its level: 0-3 low, 4-6 medium, 7-9 high, 10 severe', () => {
    const content = describeCodeGrant('bisq.eth', hot, hotFactsOf, plain)
    expect(content.choices.map((choice) => choice.risk)).toEqual(['severe', 'high', 'low'])
    expect(content.softened).toBe(false)
  })

  it('shows a high row as medium for a Level 4 site and says so; a severe row never softens', () => {
    const content = describeCodeGrant('bisq.eth', hot, hotFactsOf, level4)
    expect(content.choices.map((choice) => choice.risk)).toEqual(['severe', 'medium', 'low'])
    expect(content.softened).toBe(true)
  })

  it('does not soften when a provider warns, or the setting is off', () => {
    expect(describeCodeGrant('bisq.eth', hot, hotFactsOf, { ...level4, anyWarning: true }).choices[1]?.risk).toBe('high')
    expect(describeCodeGrant('bisq.eth', hot, hotFactsOf, { ...level4, enabled: false }).choices[1]?.risk).toBe('high')
  })
})

describe('describeCodeGrant words', () => {
  it('names the site and the module for one code', () => {
    const content = describe_(plan(code('ETH_NET_0_1', [group('read', 2)])))
    expect(content.title).toBe('bisq.eth wants to use your Ethereum network')
  })

  it('says things from your browser for several codes, and for one code nothing describes', () => {
    expect(describe_(plan(code('ETH_NET_0_1', [group('read', 2)]), code('WEB3_SCORE_0_1', [group('read', 2)]))).title).toBe('bisq.eth wants to use things from your browser')
    expect(describe_(plan(code('XMR_0_1', []))).title).toBe('bisq.eth wants to use something from your browser')
  })

  it('counts the codes still asked, not the ones declined or already granted', () => {
    const content = describe_(plan(code('ETH_NET_0_1', [group('read', 2)]), code('WEB3_SCORE_0_1', [group('read', 2)], { declined: true })))
    expect(content.title).toBe('bisq.eth wants to use your Ethereum network')
  })

  it('writes what each group learns in its own row, never among the lines under the message, and nothing for a code no module describes', () => {
    const content = describe_(plan(code('ETH_NET_0_1', [group('read', 2), group('broadcast', 4)]), code('XMR_0_1', [])))
    expect(content.choices.map((choice) => choice.detail)).toEqual([
      expect.stringContaining('\nWhat it learns: the transactions you send'),
      'Nothing answers it yet.',
      expect.stringContaining('\nWhat it learns: the addresses and contracts this site asks about')
    ])
  })

  it('keeps every group\'s learns text in the drawn spec of a three-code ask with softening on', () => {
    const three = plan(
      code('ETH_NET_0_1', [group('read', 2), group('broadcast', 8)]),
      code('BTC_NET_0_1', [group('read', 2)]),
      code('IPFS_0_1', [group('read', 2)])
    )
    const spec = normaliseSpec(codeGrantQuestion('bisq.eth', describe_(three, level4), { level: 4, badge: { level: 4, by: 'Attila' } }, []))
    const drawn = (spec.choices ?? []).map((choice) => choice.detail ?? '').join('\n')
    for (const line of ['the addresses and contracts this site asks about', 'the transactions you send', 'the content you ask for']) expect(drawn).toContain(line)
    expect(spec.facts).toHaveLength(1)
  })

  it('offers only Not now and Only this time, with the reason, when an answer cannot be remembered', () => {
    const content = describe_(plan(code('ETH_0_1', [group('addresses', 2)])), level4)
    const spec = normaliseSpec(codeGrantQuestion('bisq.eth', content, { level: 4, badge: { level: 4, by: 'Attila' } }, [], { lines: [], separateLabel: 'Separate' }, true))
    expect(spec.buttons).toEqual(['Not now', 'Only this time'])
    expect(spec.guarded).toEqual([1])
    expect(spec.detail).toContain('this time only')
    expect(spec.detail).toContain('cannot tell which connections you switched off for this site')
    expect(spec.detail).toContain('An address you pick here is kept all the same')
    expect(spec.detail).toContain('Wallet > Connections')
    expect(spec.detail).not.toContain('an answer holds')
    expect(normaliseSpec(codeGrantQuestion('bisq.eth', content, { level: 4, badge: { level: 4, by: 'Attila' } }, [], undefined, true)).buttons).toEqual(['Not now', 'Only this time'])
    const plain = normaliseSpec(codeGrantQuestion('bisq.eth', content, { level: 4, badge: { level: 4, by: 'Attila' } }, [], { lines: [], separateLabel: 'Separate' }))
    expect(plain.buttons).toEqual(['Not now', 'Only this time', 'Allow on this site'])
  })

  it('leads its facts with a provider\'s warning about the asker, in red where the panel draws it, and never softens a row', () => {
    const hot = plan(code('ETH_NET_0_1', [group('read', 2), group('broadcast', 8)]))
    const warnings = [{ by: 'Kann', kind: 'phishing' as const }, { by: 'Mira', kind: 'drainer' as const }]
    const content = describe_(hot, { ...level4, anyWarning: true })
    const spec = normaliseSpec(codeGrantQuestion('bisq.eth', content, { level: undefined, badge: { level: 4, by: 'Attila' }, warnings }, []))
    expect(spec.facts).toEqual(['Warning from Kann: phishing (+1 more)'])
    expect(content.softened).toBe(false)
    expect(spec.choices?.[0]?.risk).toBe('high')
  })

  it('puts the warning before the line that says a row was softened', () => {
    const hot = plan(code('ETH_NET_0_1', [group('broadcast', 8)]))
    const spec = normaliseSpec(codeGrantQuestion('bisq.eth', describe_(hot, level4), { level: 4, badge: { level: 4, by: 'Attila' }, warnings: [{ by: 'Kann', kind: 'malware' }] }, []))
    expect(spec.facts?.[0]).toBe('Warning from Kann: malware')
    expect(spec.facts).toHaveLength(2)
  })

  it('keeps the whole of a long definer code through the tag cut, at the head of the row\'s detail', () => {
    const long = `ETH_NET_0_1@${'definitely-not-uniswap'.padEnd(60, 'x')}.eth`
    const spec = normaliseSpec(codeGrantQuestion('bisq.eth', describe_(plan(code(long, [group('read', 2)]))), { level: undefined, badge: undefined }, []))
    expect(spec.choices?.[0]?.detail?.startsWith(`${long}\n`)).toBe(true)
  })

  it('has no rows and no title claim when nothing is left to ask', () => {
    const content = describe_(plan(code('ETH_NET_0_1', [group('read', 2, { alreadyGranted: true })])))
    expect(content.rows).toEqual([])
  })
})

describe('describeDeclaredCodes', () => {
  const declared = (p: CodeGrantPlan, room = 30, facts = plain) => describeDeclaredCodes(p, factsOf, facts, room)

  it('makes a row for each group of a described code, off, with the words, the code, who answers it and the level the code prompt draws', () => {
    const rows = declared(plan(code('ETH_NET_0_1', [group('read', 2), group('broadcast', 4)]), code('WEB3_SCORE_0_1', [group('read', 2)])))
    expect(rows.map((row) => [row.code, row.group, row.choice.id, row.risk])).toEqual([['ETH_NET_0_1', 'read', 'use0', 'low'], ['ETH_NET_0_1', 'broadcast', 'use1', 'medium'], ['WEB3_SCORE_0_1', 'read', 'use2', 'low']])
    expect(rows[0]?.choice).toEqual({ id: 'use0', icon: 'code-network', message: 'words of read', tag: 'ETH_NET_0_1', risk: 'low', detail: 'Answered by Helios (this computer) · Integration L2 · Orivon\nWhat it learns: the addresses and contracts this site asks about' })
    expect(rows.some((row) => row.choice.on === true)).toBe(false)
    const asked = describeCodeGrant('bisq.eth', plan(code('ETH_NET_0_1', [group('read', 2)])), factsOf, plain)
    expect({ ...rows[0]?.choice, id: 'r0', on: true }).toEqual(asked.choices[0])
  })

  it('leaves out a code no module describes, a declined code and a group already granted', () => {
    const rows = declared(plan(
      code('XMR_0_1', []),
      code('GONE_0_1', [group('read', 2)]),
      code('WEB3_SCORE_0_1', [group('read', 2)], { declined: true }),
      code('ETH_NET_0_1', [group('read', 2, { alreadyGranted: true }), group('broadcast', 4)])
    ))
    expect(rows.map((row) => [row.code, row.group])).toEqual([['ETH_NET_0_1', 'broadcast']])
  })

  it('shows a high row as medium for a Level 4 site and says it was softened', () => {
    const hot = plan(code('ETH_NET_0_1', [group('read', 2), group('broadcast', 8)]))
    expect(declared(hot).map((row) => [row.risk, row.softened])).toEqual([['low', false], ['high', false]])
    expect(declared(hot, 30, level4).map((row) => [row.risk, row.softened])).toEqual([['low', false], ['medium', true]])
  })

  it('draws at most the room it is given, the first rows, so a row that is not drawn is never asked for', () => {
    const many = plan(code('ETH_NET_0_1', [group('read', 2), group('broadcast', 4)]), code('WEB3_SCORE_0_1', [group('read', 2)]))
    expect(declared(many, 2).map((row) => row.choice.id)).toEqual(['use0', 'use1'])
    expect(declared(many, 0)).toEqual([])
    expect(declared(many, -3)).toEqual([])
  })
})
