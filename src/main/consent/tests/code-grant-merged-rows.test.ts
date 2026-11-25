import { describe, expect, it } from 'vitest'
import type { CodeGrantPlan, PlanCode, PlanGroup } from '../../../broker/use-contracts.js'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { createStandardsService } from '../../standards/standards-service.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { codeFactsOf } from '../code-grant-facts.js'
import { describeCodeGrant, describeDeclaredCodes } from '../code-grant-words.js'
import type { CodeFacts, FactsOf } from '../code-grant-words.js'
import { pairsOf } from '../code-row-pairs.js'

const group = (id: string, risk: number, extra: Partial<PlanGroup> = {}): PlanGroup => ({ id, words: `words of ${id}`, risk, section: 'read', alreadyGranted: false, ...extra })
const code = (name: string, groups: PlanGroup[], extra: Partial<PlanCode> = {}): PlanCode => ({ code: name, known: groups.length > 0, groups, declined: false, ...extra })
const plan = (...codes: PlanCode[]): CodeGrantPlan => ({ origin: 'https://store.example', codes, unasked: true })

const STORAGE: CodeFacts = { title: 'IPFS', icon: 'code-storage', learns: { read: 'the content you ask for', store: 'the files you keep' }, answeredBy: { read: { name: 'Orivon node', where: 'this computer', connection: { level: 2, by: 'Orivon' } } } }
const OTHER: CodeFacts = { ...STORAGE, learns: { read: 'the content you ask for', store: 'the files you keep and where you keep them' } }
const plain = { enabled: true, firstPriorityLevel4: false, anyWarning: false }
const level4 = { enabled: true, firstPriorityLevel4: true, anyWarning: false }
const same: FactsOf = () => STORAGE
const drawn = (p: CodeGrantPlan, factsOf: FactsOf = same, softening = plain, holder?: 'site' | 'integration') => describeCodeGrant('store.example', p, factsOf, softening, holder)

describe('rows that tell the person the same thing are one switch', () => {
  it('merges one group of several codes into a single row that names every code it covers', () => {
    const content = drawn(plan(code('IPFS_0_1', [group('read', 2)]), code('IPFS_0_2', [group('read', 2)]), code('IPFS_0_3', [group('read', 2)])))
    expect(content.choices).toHaveLength(1)
    expect(content.choices[0]).toMatchObject({ id: 'r0', message: 'words of read', tag: 'IPFS_0_1 +2', risk: 'low', on: true })
    expect(content.choices[0]?.detail).toBe('Covers IPFS_0_1, IPFS_0_2, IPFS_0_3\nAnswered by Orivon node (this computer) · Integration L2 · Orivon\nWhat it learns: the content you ask for')
    expect(content.rows).toEqual([{ code: 'IPFS_0_1', group: 'read', also: [{ code: 'IPFS_0_2', group: 'read' }, { code: 'IPFS_0_3', group: 'read' }] }])
  })

  it('leaves a row that no other code repeats exactly as it was, with no trace of a merge', () => {
    const content = drawn(plan(code('IPFS_0_1', [group('read', 2)])))
    expect(content.choices[0]).toMatchObject({ tag: 'IPFS_0_1' })
    expect(content.choices[0]?.detail).toBe('Answered by Orivon node (this computer) · Integration L2 · Orivon\nWhat it learns: the content you ask for')
    expect(content.rows).toEqual([{ code: 'IPFS_0_1', group: 'read' }])
  })

  it('names the codes of a long code in full in the detail, as a single row does', () => {
    const long = `TRADE_0_1@${'a'.repeat(60)}.eth`
    const content = drawn(plan(code(long, [group('read', 2)]), code('IPFS_0_2', [group('read', 2)])))
    expect(content.choices[0]?.detail?.split('\n')[0]).toBe(`Covers ${long}, IPFS_0_2`)
  })

  it('keeps rows apart when the icon, the words or who answers it differ', () => {
    const facts: Record<string, CodeFacts> = {
      A_0_1: STORAGE,
      A_0_2: STORAGE,
      B_0_1: OTHER,
      C_0_1: { ...STORAGE, answeredBy: { read: { name: 'Another node', where: 'this computer', connection: { level: 2, by: 'Orivon' } } } },
      D_0_1: { ...STORAGE, icon: 'code-network' }
    }
    const groups = [group('store', 4)]
    const content = drawn(plan(code('A_0_1', groups), code('A_0_2', groups), code('B_0_1', groups), code('C_0_1', [group('read', 4)]), code('D_0_1', groups)), (name) => facts[name])
    // B_0_1 says the same words as A_0_1 and only learns something else, which the folded row lists.
    expect(content.rows.map((row) => [row.code, (row.also ?? []).map((pair) => pair.code)])).toEqual([['A_0_1', ['A_0_2', 'B_0_1']], ['C_0_1', []], ['D_0_1', []]])
    const differentWords = drawn(plan(code('A_0_1', [group('read', 2)]), code('A_0_2', [group('read', 2, { words: 'other words' })])))
    expect(differentWords.choices).toHaveLength(2)
    const differentAnswer = drawn(plan(code('A_0_1', [group('read', 2)]), code('C_0_1', [group('read', 2)])), (name) => facts[name === 'A_0_1' ? 'A_0_1' : 'C_0_1'])
    expect(differentAnswer.choices).toHaveLength(2)
  })

  it('lists each distinct line of what the parts learn once, under the Covers line, in the order of the codes', () => {
    const facts: Record<string, CodeFacts> = { A_0_1: STORAGE, A_0_2: OTHER, A_0_3: STORAGE, A_0_4: { ...STORAGE, learns: { read: 'the content you ask for and the names you look up' } } }
    const content = drawn(plan(code('A_0_1', [group('read', 2)]), code('A_0_2', [group('read', 2)]), code('A_0_3', [group('read', 2)]), code('A_0_4', [group('read', 2)])), (name) => facts[name])
    expect(content.choices).toHaveLength(1)
    expect(content.choices[0]?.detail).toBe([
      'Covers A_0_1, A_0_2, A_0_3, A_0_4',
      'Answered by Orivon node (this computer) · Integration L2 · Orivon',
      'What it learns: the content you ask for',
      'What it learns: the content you ask for and the names you look up'
    ].join('\n'))
    // Only the learns lines of the parts that read differently are told: A_0_2 has no group of that id in its learns, so it adds nothing.
    const quiet = drawn(plan(code('A_0_1', [group('read', 2)]), code('A_0_2', [group('read', 2)])), (name) => name === 'A_0_2' ? { ...STORAGE, learns: {} } : STORAGE)
    expect(quiet.choices).toHaveLength(1)
    expect(quiet.choices[0]?.detail?.split('\n').filter((line) => line.startsWith('What it learns: '))).toEqual(['What it learns: the content you ask for'])
  })

  it('shows the merged row at the highest risk of its parts and sorts it by that risk', () => {
    const content = drawn(plan(code('IPFS_0_1', [group('read', 2)]), code('B_0_1', [group('words', 6)]), code('IPFS_0_2', [group('read', 8)])), (name) => name === 'B_0_1' ? OTHER : STORAGE)
    expect(content.choices.map((choice) => [choice.message, choice.risk])).toEqual([['words of read', 'high'], ['words of words', 'medium']])
    expect(content.rows[0]).toEqual({ code: 'IPFS_0_1', group: 'read', also: [{ code: 'IPFS_0_2', group: 'read' }] })
  })

  it('softens a merged row by its highest risk, as a single row of that risk would be', () => {
    const content = drawn(plan(code('IPFS_0_1', [group('read', 2)]), code('IPFS_0_2', [group('read', 8)])), same, level4)
    expect(content.choices[0]).toMatchObject({ risk: 'medium' })
    expect(content.softened).toBe(true)
  })

  it('keeps the order of the codes asked inside a row, and the riskiest-first order among rows', () => {
    const content = drawn(plan(code('IPFS_0_3', [group('read', 2), group('store', 8)]), code('IPFS_0_1', [group('read', 2), group('store', 8)])))
    expect(content.choices.map((choice) => [choice.message, choice.tag])).toEqual([['words of store', 'IPFS_0_3 +1'], ['words of read', 'IPFS_0_3 +1']])
    expect(content.rows[0]?.also).toEqual([{ code: 'IPFS_0_1', group: 'store' }])
  })

  it('never merges the groups of one code, or a code no module describes', () => {
    const twins = drawn(plan(code('IPFS_0_1', [group('read', 2), group('also', 2, { words: 'words of read' })])), () => ({ ...STORAGE, learns: { read: 'x', also: 'x' }, answeredBy: {} }))
    expect(twins.choices).toHaveLength(2)
    const unknown = drawn(plan(code('XMR_0_1', []), code('XMR_0_2', [])))
    expect(unknown.choices).toHaveLength(2)
    expect(unknown.rows).toEqual([{ code: 'XMR_0_1', group: undefined }, { code: 'XMR_0_2', group: undefined }])
  })

  it('never merges a row that carries a daily budget, or the figure for what the site may use through an integration', () => {
    const metered: FactsOf = () => ({ ...STORAGE, meters: { read: 'requests' } })
    const budgeted = drawn(plan(code('IPFS_0_1', [group('read', 2)]), code('IPFS_0_2', [group('read', 2)])), metered, plain, 'site')
    expect(budgeted.choices).toHaveLength(2)
    expect(budgeted.rows.every((row) => row.also === undefined && row.budgeted === true)).toBe(true)
    const through: FactsOf = () => ({ ...STORAGE, through: { read: { code: 'LLM_0_1', group: 'respond', unit: 'tokens', holderBudget: 200_000, name: 'Agent' } } })
    const via = drawn(plan(code('IPFS_0_1', [group('read', 2)]), code('IPFS_0_2', [group('read', 2)])), through, plain, 'site')
    expect(via.choices).toHaveLength(2)
    expect(via.rows.every((row) => row.also === undefined && row.through !== undefined)).toBe(true)
  })

  it('does not change what the title says: two codes asked is still things from the browser', () => {
    const content = drawn(plan(code('IPFS_0_1', [group('read', 2)]), code('IPFS_0_2', [group('read', 2)])))
    expect(content.title).toBe('store.example wants to use things from your browser')
    expect(drawn(plan(code('IPFS_0_1', [group('read', 2)]))).title).toBe('store.example wants to use your IPFS')
  })

  it('reads every pair a row stands for, the row\'s own first', () => {
    const [row] = drawn(plan(code('IPFS_0_1', [group('read', 2)]), code('IPFS_0_2', [group('read', 2)]))).rows
    expect(row === undefined ? [] : pairsOf(row)).toEqual([{ code: 'IPFS_0_1', group: 'read' }, { code: 'IPFS_0_2', group: 'read' }])
    expect(pairsOf({ code: 'XMR_0_1', group: undefined })).toEqual([{ code: 'XMR_0_1', group: undefined }])
  })
})

describe('the first visit\'s rows merge the same way', () => {
  const declared = (p: CodeGrantPlan, room = 30) => describeDeclaredCodes(p, same, plain, room)

  it('draws one row for the group a manifest declares in several versions, off, with an id by position', () => {
    const rows = declared(plan(code('IPFS_0_1', [group('read', 2), group('store', 4)]), code('B_0_1', [group('read', 2, { words: 'other' })]), code('IPFS_0_2', [group('read', 2), group('store', 4)])))
    expect(rows.map((row) => [row.choice.id, row.code, row.group, (row.also ?? []).map((pair) => pair.code), row.choice.on])).toEqual([
      ['use0', 'IPFS_0_1', 'read', ['IPFS_0_2'], undefined],
      ['use1', 'IPFS_0_1', 'store', ['IPFS_0_2'], undefined],
      ['use2', 'B_0_1', 'read', [], undefined]
    ])
    expect(rows[0]?.choice.detail?.startsWith('Covers IPFS_0_1, IPFS_0_2\n')).toBe(true)
  })

  it('counts the merged rows against the room, so a version folded into another costs no room', () => {
    const p = plan(code('IPFS_0_1', [group('read', 2), group('store', 4)]), code('IPFS_0_2', [group('read', 2), group('store', 4)]), code('IPFS_0_3', [group('read', 2), group('store', 4)]))
    expect(declared(p, 2).map((row) => row.group)).toEqual(['read', 'store'])
    expect(declared(p, 1).map((row) => row.group)).toEqual(['read'])
  })

  it('never merges a row of a metered group, whose number is its own', () => {
    const metered: FactsOf = () => ({ ...STORAGE, meters: { read: 'requests' } })
    const rows = describeDeclaredCodes(plan(code('IPFS_0_1', [group('read', 2)]), code('IPFS_0_2', [group('read', 2)])), metered, plain, 30)
    expect(rows).toHaveLength(2)
  })
})

describe('the store\'s declared codes, from the official standards', () => {
  const STORE_CODES = ['ETH_NET_0_1_READONLY', 'ETH_0_1', 'ETH_NET_0_1', 'ETHFS_0_1', 'IPFS_0_1', 'SWARM_0_1', 'IPFS_0_2', 'SWARM_0_2', 'IPFS_0_3', 'SWARM_0_3']

  function declaredPlan (service: ReturnType<typeof createStandardsService>): CodeGrantPlan {
    const use = createUseCapability({ ledger: new CodeGrantLedger({ now: () => 1000 }), standards: service.view, now: () => 1000, canonical: (origin) => origin })
    const asked = use.plan('https://store.example', STORE_CODES)
    return { ...asked, codes: asked.codes.filter((entry) => entry.known && !entry.declined && entry.groups.some((candidate) => !candidate.alreadyGranted)), unasked: true }
  }

  const providers = (service: ReturnType<typeof createStandardsService>): void => {
    const node = (id: string, name: string, codes: readonly string[]): CodeProvider => ({ id, name, where: 'this computer', codes, call: async () => null })
    service.providers.add(node('ipfs', 'IPFS node', ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3']))
    service.providers.add(node('swarm', 'Swarm node', ['SWARM_0_1', 'SWARM_0_2', 'SWARM_0_3']))
    service.providers.add(node('eth', 'Ethereum node', ['ETH_NET_0_1']))
  }

  for (const [label, install] of [['with no provider installed', () => {}], ['with the nodes installed', providers]] as const) {
    it(`asks no two rows that say the same words, and keeps every group of every code reachable, ${label}`, () => {
      const service = createStandardsService()
      install(service)
      const asked = declaredPlan(service)
      const wanted = asked.codes.flatMap((entry) => entry.groups.filter((candidate) => !candidate.alreadyGranted).map((candidate) => `${entry.code}:${candidate.id}`)).sort()
      const rows = describeDeclaredCodes(asked, codeFactsOf(service), plain, 30)

      const reached = rows.flatMap((row) => pairsOf(row).map((pair) => `${pair.code}:${pair.group ?? ''}`))
      expect(reached.sort()).toEqual(wanted)
      expect(new Set(reached).size).toBe(reached.length)

      // What a row says apart from the codes it covers and what each of them learns: the icon, the words and who answers it.
      const said = rows.map((row) => `${row.choice.icon ?? ''}\n${row.choice.message}\n${(row.choice.detail ?? '').split('\n').filter((line) => !line.startsWith('Covers ') && !line.startsWith('What it learns: ')).join('\n')}`)
      expect(new Set(said).size).toBe(rows.length)
      expect(rows.length).toBeLessThan(wanted.length)
      expect(rows.length).toBeLessThanOrEqual(30)
    })
  }

  it('folds the versions of a group that say the same words into one row, and tells what each of them learns', () => {
    const service = createStandardsService()
    providers(service)
    const rows = describeDeclaredCodes(declaredPlan(service), codeFactsOf(service), plain, 30)
    const covers = rows.map((row) => [row.choice.message, pairsOf(row).map((pair) => pair.code)])
    expect(covers).toContainEqual(['Read the Ethereum blockchain: balances, transactions and contract data', ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1']])
    expect(covers).toContainEqual(['Read files from IPFS', ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3']])
    expect(covers).toContainEqual(['Keep files on this computer through IPFS', ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3']])
    expect(covers).toContainEqual(['Read files from Swarm', ['SWARM_0_1', 'SWARM_0_2', 'SWARM_0_3']])
    expect(covers).toContainEqual(['Publish files from this computer to the IPFS network', ['IPFS_0_2', 'IPFS_0_3']])
    // The third version's read also looks up IPNS names: its line is told beside the first two versions' line, which both say the same.
    const read = rows.find((row) => row.choice.message === 'Read files from IPFS')
    expect(read?.choice.detail?.split('\n').filter((line) => line.startsWith('What it learns: '))).toEqual([
      'What it learns: the content ids and paths the site asks for; peers can see which content is fetched',
      'What it learns: the content ids, IPNS names and paths the site asks for, the signed records of names and who provides a content id; peers can see which content is fetched and which names are looked up'
    ])
  })
})
