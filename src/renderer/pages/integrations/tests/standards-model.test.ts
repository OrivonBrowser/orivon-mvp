import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { standardPath } from '../path-model.js'
import { DEFAULT_QUERY, OTHER_GROUP, STANDARD_GROUPS, ariaSortOf, decisionOf, groupOfModule, groupOfRow, groupSummaries, heldWords, isFiltered, pathTarget, shownFacts, sortedBy, sortedWords, standardFacts } from '../standards-model.js'
import type { StandardFact, StandardsQuery } from '../standards-model.js'
import type { IntegrationRow, PackageCard, Snapshot } from '../types.js'

/** The module facts main sends with the row of an official code. */
function moduleOf (code: string): IntegrationRow['module'] {
  const official = OFFICIAL_MODULES.find((module) => module.code === code)
  if (official === undefined) return undefined
  return { kind: official.kind, ...(official.nodeKind === undefined ? {} : { nodeKind: official.nodeKind }), ...(official.browserOnly === true ? { browserOnly: true as const } : {}), ...(official.coreAnswered === true ? { coreAnswered: true as const } : {}) }
}

function row (code: string, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  const module = moduleOf(code)
  return { id: `builtin:std-${code}`, ...(module === undefined ? {} : { module }), key: 'standard', type: 'standard', name: `Meaning of ${code}`, code, builtIn: true, state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

const snapshot = (rows: IntegrationRow[]): Snapshot => ({ rows, groups: [], gaps: [] })
const facts = (rows: IntegrationRow[], cards: readonly PackageCard[] = []): StandardFact[] => standardFacts(snapshot(rows), cards)
const codes = (list: readonly StandardFact[]): string[] => list.map((fact) => fact.code)
const asked = (extra: Partial<StandardsQuery>): StandardsQuery => ({ ...DEFAULT_QUERY, ...extra })

/** The section each official code stood in before the sections were read from the modules. */
const EARLIER_GROUP: Readonly<Record<string, string>> = {
  BOLTZ_NET_0_1: 'Networks', BTC_0_1: 'Networks', BTC_NET_0_1: 'Networks', ETH_0_1: 'Networks', ETH_NET_0_1: 'Networks', GNOSIS_NET_0_1: 'Networks',
  THORNODE_NET_0_1: 'Networks', SEPOLIA_NET_0_1: 'Networks', HOODI_NET_0_1: 'Networks',
  NAMES_0_1: 'Names', NAMES_0_2: 'Names', NAMES_0_3: 'Names', NAMES_PAY_0_1: 'Names', NAMES_OWNER_0_1: 'Names', PROTOCOL_0_1: 'Names',
  BTC_PRICE_0_1: 'Money', ETH_PRICE_0_1: 'Money', FACILITATOR_0_1: 'Money', PAY_0_1: 'Money', LINK_PAYMENT_0_1: 'Money',
  ACCOUNT_0_1: 'Accounts', ADDRESS_LIST_0_1: 'Accounts', CRYPTO_ACCESS_0_1: 'Accounts', CRYPTO_RULES_0_1: 'Accounts', CRYPTO_RULES_0_2: 'Accounts', NOSTR_0_1: 'Accounts', PASSWORD_0_1: 'Accounts',
  ETHFS_0_1: 'Storage', IPFS_0_1: 'Storage', IPFS_0_2: 'Storage', IPFS_0_3: 'Storage', SWARM_0_1: 'Storage', SWARM_0_2: 'Storage', SWARM_0_3: 'Storage',
  DATA_GATHERING_0_1: 'Data and agents', INTEGRATION_LIST_0_1: 'Data and agents', LLM_0_1: 'Data and agents', WEB3_SCORE_0_1: 'Data and agents', WEB_FETCH_0_1: 'Data and agents', WIDGETS_0_1: 'Data and agents'
}

/** The codes whose module the rule places in another section than the one they stood in: two wallets among the Accounts, and the two codes the core answers among Data and agents. */
const MOVED: Readonly<Record<string, string>> = { BTC_0_1: 'Accounts', ETH_0_1: 'Accounts', CRYPTO_ACCESS_0_1: 'Data and agents', PAY_0_1: 'Data and agents' }

describe('the section of each code', () => {
  it('is read from the module, and every official module but the four named keeps the section it stood in', () => {
    const placed = Object.fromEntries(OFFICIAL_MODULES.map((module) => [module.code, groupOfModule(module)]))
    expect(Object.keys(placed).sort()).toEqual(Object.keys(EARLIER_GROUP).sort())
    expect(placed).toEqual({ ...EARLIER_GROUP, ...MOVED })
  })

  it('puts every official module in one of the six sections, and none in Other', () => {
    const sections = new Set(OFFICIAL_MODULES.map((module) => groupOfModule(module)))
    expect(sections).toEqual(new Set(STANDARD_GROUPS))
  })

  it('places a module by its kind, the kind of node it defines and who may ask for it', () => {
    expect(groupOfModule({ kind: 'network-node', nodeKind: 'chain' })).toBe('Networks')
    expect(groupOfModule({ kind: 'network-node', nodeKind: 'network' })).toBe('Storage')
    expect(groupOfModule({ kind: 'network-node', nodeKind: 'price' })).toBe('Money')
    expect(groupOfModule({ kind: 'network-node' })).toBe('Data and agents')
    expect(groupOfModule({ kind: 'network-node', browserOnly: true })).toBe('Networks')
    expect(groupOfModule({ kind: 'core', coreAnswered: true })).toBe('Data and agents')
    expect(groupOfModule({ kind: 'core', browserOnly: true })).toBe('Accounts')
    expect(groupOfModule({ kind: 'payment' })).toBe('Money')
    expect(groupOfModule({ kind: 'a-kind-this-build-has-not-heard-of' })).toBe(OTHER_GROUP)
  })

  it('puts a row whose code no module of the browser defines in Other', () => {
    expect(groupOfRow(row('TICK_0_1'))).toBe(OTHER_GROUP)
    expect(groupOfRow(row('ETH_NET_0_1'))).toBe('Networks')
  })
})

describe('the facts of a row', () => {
  it('are drawn from the row and the package that holds it', () => {
    const card = { name: 'orivon.components', title: 'Orivon Components', builtIn: true, verified: false, hasGui: false, members: [{ type: 'standard', name: 'x', entry: 'builtin:std-ETH_0_1' }] } as PackageCard
    const [fact] = facts([row('ETH_0_1')], [card])
    expect(fact).toMatchObject({ code: 'ETH_0_1', group: 'Accounts', meaning: 'Meaning of ETH_0_1', origin: 'Built in', on: true, locked: false, status: 'On', package: { name: 'orivon.components', title: 'Orivon Components' } })
  })

  it('leave the package unknown until the packages are read, and for a row no package holds', () => {
    expect(facts([row('ETH_0_1')])[0]?.package).toBeNull()
  })

  it('say Off for a row that is off and Turned off, with no way to turn it on, for one Orivon turned off', () => {
    const list = facts([row('ETH_0_1', { state: 'off' }), row('BTC_0_1', { state: 'off', turnedOff: 'revoked' })])
    expect(list.find((fact) => fact.code === 'ETH_0_1')).toMatchObject({ status: 'Off', on: false, locked: false })
    expect(list.find((fact) => fact.code === 'BTC_0_1')).toMatchObject({ status: 'Turned off', on: false, locked: true })
  })

  it('carry who still holds a grant of a standard that is off, and none for one that is on or that nobody holds', () => {
    const held = { sites: 2, integrations: 1 }
    const list = facts([row('ETH_NET_0_1', { state: 'off', held }), row('BTC_NET_0_1', { state: 'off' }), row('NAMES_0_1', { held }), row('IPFS_0_1', { state: 'off', turnedOff: 'a revocation', held })])
    expect(list.map((fact) => [fact.code, fact.held])).toEqual([['BTC_NET_0_1', null], ['ETH_NET_0_1', held], ['NAMES_0_1', null], ['IPFS_0_1', held]])
  })

  it('name an installed standard by the site that offered it, in the group Other', () => {
    const [fact] = facts([row('TICK_0_1', { id: 'https://site.example#tick', builtIn: false, site: 'site.example' })])
    expect(fact).toMatchObject({ group: 'Other', origin: 'site.example' })
  })

  it('take the row\'s name for the code when the row carries none', () => {
    const { code: _, ...bare } = row('X_0_1')
    expect(facts([bare as IntegrationRow])[0]?.code).toBe('Meaning of X_0_1')
  })

  it('stand in the natural order: by group, then by code as characters, with Other last', () => {
    const list = facts([row('TICK_0_1'), row('WEB_FETCH_0_1'), row('WEB3_SCORE_0_1'), row('NAMES_0_2'), row('BTC_NET_0_1'), row('ETH_NET_0_1')])
    expect(codes(list)).toEqual(['BTC_NET_0_1', 'ETH_NET_0_1', 'NAMES_0_2', 'WEB3_SCORE_0_1', 'WEB_FETCH_0_1', 'TICK_0_1'])
    expect(list.map((fact) => fact.at)).toEqual([0, 1, 2, 3, 4, 5])
  })
})

describe('the filter', () => {
  const list = facts([row('ETH_NET_0_1', { name: 'Ethereum network' }), row('BTC_NET_0_1', { name: 'Bitcoin network' }), row('NAMES_0_1', { name: 'Names' }), row('IPFS_0_1', { name: 'IPFS' })])

  it('keeps the codes whose code, meaning or group holds the words, however they are cased', () => {
    expect(codes(shownFacts(list, asked({ text: 'net_0' })))).toEqual(['BTC_NET_0_1', 'ETH_NET_0_1'])
    expect(codes(shownFacts(list, asked({ text: ' BITCOIN ' })))).toEqual(['BTC_NET_0_1'])
    expect(codes(shownFacts(list, asked({ text: 'storage' })))).toEqual(['IPFS_0_1'])
  })

  it('keeps the codes of the chosen group, with or without words', () => {
    expect(codes(shownFacts(list, asked({ group: 'Networks' })))).toEqual(['BTC_NET_0_1', 'ETH_NET_0_1'])
    expect(codes(shownFacts(list, asked({ group: 'Networks', text: 'ethereum' })))).toEqual(['ETH_NET_0_1'])
    expect(shownFacts(list, asked({ group: 'Money' }))).toEqual([])
  })

  it('is on once there are words or a group, and not for spaces alone', () => {
    expect([isFiltered(DEFAULT_QUERY), isFiltered(asked({ text: '  ' })), isFiltered(asked({ text: 'a' })), isFiltered(asked({ group: 'Names' }))]).toEqual([false, false, true, true])
  })
})

describe('the sort', () => {
  const list = facts([
    row('ETH_NET_0_1', { name: 'Ethereum network', state: 'off' }),
    row('BTC_NET_0_1', { name: 'bitcoin network' }),
    row('NAMES_0_1', { name: 'Names' }),
    row('TICK_0_1', { name: 'Tick', builtIn: false, site: 'a.example' })
  ])

  it('starts by group, ascending, and a press on the head of the column sorted goes descending', () => {
    expect(codes(shownFacts(list, DEFAULT_QUERY))).toEqual(['BTC_NET_0_1', 'ETH_NET_0_1', 'NAMES_0_1', 'TICK_0_1'])
    const pressed = sortedBy(DEFAULT_QUERY, 'group')
    expect(pressed).toMatchObject({ sort: 'group', dir: 'descending' })
    expect(codes(shownFacts(list, pressed))).toEqual(['TICK_0_1', 'NAMES_0_1', 'ETH_NET_0_1', 'BTC_NET_0_1'])
    expect(sortedBy(pressed, 'group').dir).toBe('ascending')
  })

  it('starts another column ascending', () => {
    expect(sortedBy(sortedBy(DEFAULT_QUERY, 'group'), 'code')).toMatchObject({ sort: 'code', dir: 'ascending' })
  })

  it('sorts by code, by meaning without regard to case, by origin and by status with the codes that are on first', () => {
    expect(codes(shownFacts(list, asked({ sort: 'code', dir: 'descending' })))).toEqual(['TICK_0_1', 'NAMES_0_1', 'ETH_NET_0_1', 'BTC_NET_0_1'])
    expect(codes(shownFacts(list, asked({ sort: 'meaning' })))).toEqual(['BTC_NET_0_1', 'ETH_NET_0_1', 'NAMES_0_1', 'TICK_0_1'])
    expect(codes(shownFacts(list, asked({ sort: 'origin' })))).toEqual(['TICK_0_1', 'BTC_NET_0_1', 'ETH_NET_0_1', 'NAMES_0_1'])
    expect(codes(shownFacts(list, asked({ sort: 'status' })))).toEqual(['BTC_NET_0_1', 'NAMES_0_1', 'TICK_0_1', 'ETH_NET_0_1'])
  })

  it('says how the table is sorted, in words and as the head\'s aria-sort', () => {
    expect(sortedWords(DEFAULT_QUERY)).toBe('Sorted by Group, ascending')
    expect(sortedWords(asked({ sort: 'code', dir: 'descending' }))).toBe('Sorted by Standard, descending')
    const query = asked({ sort: 'meaning', dir: 'descending' })
    expect(['group', 'meaning'].map((key) => ariaSortOf(query, key as 'group' | 'meaning'))).toEqual(['none', 'descending'])
  })
})

describe('the group cards', () => {
  const list = facts([row('ETH_NET_0_1'), row('BTC_NET_0_1', { state: 'off' }), row('NAMES_0_1', { state: 'off', turnedOff: 'revoked' }), row('NAMES_0_2'), row('TICK_0_1')])

  it('hold a card for each group that has a code, the six in their order and Other after them, none for an empty group', () => {
    expect(groupSummaries(list).map((summary) => summary.name)).toEqual(['Networks', 'Names', 'Other'])
  })

  it('say how many are on, as words and as a percentage', () => {
    expect(groupSummaries(list).map((summary) => [summary.words, summary.percent])).toEqual([['1 of 2 on', 50], ['1 of 2 on', 50], ['1 of 1 on', 100]])
  })

  it('ask a switch for each code that is off, never for one Orivon turned off, and none when all are on', () => {
    const [networks, names, other] = groupSummaries(list)
    expect(codes(networks?.turnable ?? [])).toEqual(['BTC_NET_0_1'])
    expect(names?.turnable).toEqual([])
    expect(other?.turnable).toEqual([])
  })
})

describe('how it decides', () => {
  it('says how many codes are on and names the ones that are off', () => {
    const decision = decisionOf(facts([row('ETH_0_1'), row('BTC_0_1'), row('DATA_GATHERING_0_1', { state: 'off' })]))
    expect(decision).toMatchObject({ on: 2, total: 3, words: '2 of 3 on', percent: 67, off: 'Off: DATA_GATHERING_0_1. Everything else can be asked for.' })
  })

  it('names three codes that are off and counts the rest', () => {
    const off = ['A_0_1', 'B_0_1', 'C_0_1', 'D_0_1', 'E_0_1'].map((code) => row(code, { state: 'off' }))
    expect(decisionOf(facts([row('ETH_0_1'), ...off])).off).toBe('Off: A_0_1, B_0_1, C_0_1 and 2 more. Everything else can be asked for.')
  })

  it('says every code can be asked for when none is off', () => {
    expect(decisionOf(facts([row('ETH_0_1')])).off).toBe('Every standard is on, so every code can be asked for.')
  })
})

describe('the code the PATH strip reads', () => {
  const list = facts([row('ETH_NET_0_1'), row('BTC_NET_0_1'), row('NAMES_0_1', { state: 'off' }), row('NAMES_0_2', { state: 'off' })])

  it('is the first one the table shows while it is narrowed by words or a group', () => {
    const query = asked({ text: 'names_0_2' })
    expect(pathTarget(list, shownFacts(list, query), query)?.code).toBe('NAMES_0_2')
    const group = asked({ group: 'Networks', sort: 'code', dir: 'descending' })
    expect(pathTarget(list, shownFacts(list, group), group)?.code).toBe('ETH_NET_0_1')
  })

  it('is the first code that is off when nothing narrows the table, else the first code', () => {
    expect(pathTarget(list, shownFacts(list, DEFAULT_QUERY), DEFAULT_QUERY)?.code).toBe('NAMES_0_1')
    const allOn = facts([row('ETH_NET_0_1'), row('BTC_NET_0_1')])
    expect(pathTarget(allOn, shownFacts(allOn, DEFAULT_QUERY), DEFAULT_QUERY)?.code).toBe('BTC_NET_0_1')
  })

  it('falls back to the first code that is off when the words match nothing, and to nothing for an empty list', () => {
    const query = asked({ text: 'zzz' })
    expect(pathTarget(list, shownFacts(list, query), query)?.code).toBe('NAMES_0_1')
    expect(pathTarget([], [], DEFAULT_QUERY)).toBeUndefined()
  })
})

describe('the path of a code', () => {
  const read = (code: string, on: boolean): string[] => standardPath(code, on).chips.map((chip) => `${chip.look}: ${[chip.pre, chip.text].filter((part) => part !== undefined).join(' ')}`)

  it('runs from the request through the switch to "can be asked for" when the code is on, with the arrows lit up to the switch', () => {
    const path = standardPath('ETH_0_1', true)
    expect(read('ETH_0_1', true)).toEqual(['cause: A site asks for ETH_0_1', 'first: on', 'answer: can be asked for'])
    expect(path.chips.map((chip) => chip.lit)).toEqual([true, true, false])
    expect(path.chips[1]?.mark).toEqual({ kind: 'glyph', glyph: 'power' })
    expect(path.words).toBe('A site asks for ETH_0_1, it is on, so it can be asked for.')
  })

  it('stops at the switch and says refused when the code is off', () => {
    const path = standardPath('DATA_GATHERING_0_1', false)
    expect(read('DATA_GATHERING_0_1', false)).toEqual(['cause: A site asks for DATA_GATHERING_0_1', 'skipped: off', 'miss: refused'])
    expect(path.chips.map((chip) => chip.lit)).toEqual([true, false, false])
    expect(path.chips[1]?.title).toBe('DATA_GATHERING_0_1 is off')
    expect(path.words).toBe('A site asks for DATA_GATHERING_0_1, it is off, so the request is refused.')
  })

  it('writes the code in its own face', () => {
    expect(standardPath('ETH_0_1', true).chips[0]?.mono).toBe(true)
  })
})

describe('the line under a standard that is off and held', () => {
  it('says who the switch stopped, the sites and then the integrations, each counted', () => {
    expect(heldWords({ sites: 2, integrations: 1 })).toBe('Stopped for 2 sites and 1 integration holding a grant of it.')
    expect(heldWords({ sites: 1, integrations: 3 })).toBe('Stopped for 1 site and 3 integrations holding a grant of it.')
  })

  it('names only the kind that holds one', () => {
    expect(heldWords({ sites: 1, integrations: 0 })).toBe('Stopped for 1 site holding a grant of it.')
    expect(heldWords({ sites: 0, integrations: 2 })).toBe('Stopped for 2 integrations holding a grant of it.')
  })
})
