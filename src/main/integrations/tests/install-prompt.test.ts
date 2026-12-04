import { CAMERA_DETAIL, HID_DETAIL } from '../capability-words.js'
import { describe, expect, it } from 'vitest'
import { providerNameShown, QUALIFIER } from '../../../trust/provider-name.js'
import { MAX_FACTS, normaliseSpec } from '../../shell/question/question-spec.js'
import type { QuestionResult } from '../../shell/question/question-spec.js'
import { liveDoublePress } from '../../shell/question/question-rows.js'
import { ADD_TO_BROWSER, CANCEL, describeInstall, fits, readInstallAnswer, scoreFact } from '../install-prompt.js'
import type { PromptItem, PromptModel } from '../install-prompt.js'
import type { PlannedUse } from '../planned-uses.js'

const ORIGIN = 'https://score.example'

const score: PromptItem = {
  id: `${ORIGIN}#score`,
  name: 'Attila Score',
  type: 'web3-score',
  grants: [
    { id: 'web3-score', risk: 6, words: 'Judges every site you visit', optional: false },
    { id: 'background', risk: 6, words: 'Runs while the browser runs', optional: true }
  ],
  uses: [],
  titles: {},
  conformance: undefined
}

const ethRead: PlannedUse = {
  code: 'ETH_NET_0_1_READONLY',
  optional: false,
  why: 'to read balances',
  defined: true,
  official: true,
  reachesKeys: false,
  groups: [{ id: 'read', words: 'Read your Ethereum balances', risk: 1, section: 'read', reach: 'free' }],
  flags: [],
  answeredBy: [{ id: 'builtin:helios', name: 'Helios', where: 'this computer' }]
}

const ipfsStore: PlannedUse = {
  code: 'IPFS_0_1',
  optional: true,
  why: 'to keep your files',
  defined: true,
  official: true,
  reachesKeys: false,
  groups: [
    { id: 'read', words: 'Read files from IPFS', risk: 2, section: 'read', reach: 'sends' },
    { id: 'store', words: 'Keep files on this computer', risk: 4, section: 'write', reach: 'writes' }
  ],
  flags: ['Can send what it sees out through IPFS reads', 'Can send data out through IPFS (add)'],
  answeredBy: [{ id: 'builtin:ipfs-node', name: 'The IPFS node', where: 'this computer' }]
}

const model = (items: readonly PromptItem[], badge: PromptModel['score']['badge'] = { level: 3, by: 'Attila' }, level: 3 | 4 | undefined = undefined): PromptModel =>
  ({ origin: ORIGIN, score: { level, badge }, items })

const pressed = (response: number, chosen?: readonly string[]): QuestionResult =>
  ({ response, checkboxChecked: false, clicked: true, ...(chosen === undefined ? {} : { chosen }) })

describe('the question for an AI agent while AI agents are off', () => {
  const agent: PromptItem = { ...score, id: 'https://agent.example#helper', name: 'Helper', type: 'ai-agent' }

  it('says that adding it turns AI agents on, naming it, and says nothing of the kind when they are on', () => {
    const off = describeInstall({ ...model([agent]), turnsAgentsOn: true }).question
    expect(off.message).toBe('Helper from https://score.example will be used by your browser for every site. AI agents are off in your browser, and adding Helper turns them on.')
    expect(describeInstall({ ...model([agent]), turnsAgentsOn: false }).question.message).toBe('Helper from https://score.example will be used by your browser for every site.')
    expect(describeInstall(model([agent])).question.message).not.toContain('turns them on')
  })

  it('says it for a list that holds an agent, without naming one among several', () => {
    const several = describeInstall({ ...model([agent, score]), turnsAgentsOn: true }).question
    expect(several.message).toBe('These will be used by your browser for every site. AI agents are off in your browser, and adding an AI agent turns them on.')
  })
})

describe('the question for one integration', () => {
  const content = describeInstall(model([score]))
  const { question } = content

  it('names the integration and the site, and shows the site\'s score beside its origin', () => {
    expect(question.title).toBe('Add Attila Score to your browser?')
    expect(question.message).toBe('Attila Score from https://score.example will be used by your browser for every site.')
    expect(question.origin).toBe('https://score.example')
    expect(question.badge).toEqual({ level: 3, by: 'Attila' })
    expect(question.kind).toBe('consent')
  })

  it('has a required row with no switch for the type, and the background row on to start with', () => {
    expect(question.choices).toEqual([
      { id: 'r0', icon: 'code-network', message: 'Web3 Score provider: judges every site you visit', risk: 'medium', fixed: true, tag: 'Required' },
      { id: 'r1', icon: 'code-network', message: 'Runs while the browser runs', risk: 'medium', on: true }
    ])
  })

  it('says what is checked and that it uses nothing from the browser', () => {
    expect(question.facts).toEqual(['Web3 Score: L3 by Attila', 'Uses from your browser: none'])
  })

  it.each([
    ['seven Braille blanks', `Orivon${'\u2800'.repeat(7)}`],
    ['seven variation selectors', `Orivon${'\ufe0f'.repeat(7)}`],
    ['forty supplement selectors', `Orivon${'\u{e0100}'.repeat(40)}`],
    ['a plain name of seventy characters', `Orivon${'x'.repeat(64)}`]
  ])('keeps the qualifier of a provider named by %s whole in the score fact', (_what, name) => {
    const by = providerNameShown(name, [])
    const fact = scoreFact({ level: 4, badge: { level: 4, by } })
    expect(fact).toBe(`Web3 Score: L4 by ${by}`)
    expect(normaliseSpec(describeInstall(model([score], { level: 4, by })).question).facts?.[0]).toBe(fact)
    expect(fact.endsWith(QUALIFIER)).toBe(true)
  })

  it('has the buttons Cancel and Add to browser, and the one that adds is guarded', () => {
    expect(question.buttons).toEqual(['Cancel', 'Add to browser'])
    expect(question.cancelId).toBe(CANCEL)
    expect(question.guarded).toEqual([ADD_TO_BROWSER])
  })

  it('survives the panel\'s own cleaning whole', () => {
    expect(normaliseSpec(question).choices).toEqual(question.choices)
    expect(normaliseSpec(question).facts).toEqual(question.facts)
  })

  it('says Not rated for a site with no score, and draws no badge', () => {
    const unrated = describeInstall(model([score], { level: null })).question
    expect(unrated.facts?.[0]).toBe('Web3 Score: Not rated')
    const pending = describeInstall({ origin: ORIGIN, score: { level: undefined, badge: undefined }, items: [score] }).question
    expect(pending.facts?.[0]).toBe('Web3 Score: Not rated')
    expect(pending.badge).toBeUndefined()
  })

  it('reports the tests that ran', () => {
    const checked = describeInstall(model([{ ...score, conformance: { passed: 12, answered: 0, ran: 12, skipped: 0, failed: [] } }])).question
    expect(checked.facts).toContain('Checked: 12 tests passed')
    const one = describeInstall(model([{ ...score, conformance: { passed: 1, answered: 0, ran: 1, skipped: 0, failed: [] } }])).question
    expect(one.facts).toContain('Checked: 1 test passed')
  })
})

describe('the icon beside the question', () => {
  const icon = 'data:image/png;base64,iVBORw0KGgo='

  it('is the icon of the one integration the question is about, and survives the panel\'s cleaning', () => {
    const { question } = describeInstall(model([{ ...score, icon }]))
    expect(question.icon).toBe(icon)
    expect(normaliseSpec(question).icon).toBe(icon)
  })

  it('is left out when the integration has none, and when several are asked about together', () => {
    expect(describeInstall(model([score])).question).not.toHaveProperty('icon')
    const other: PromptItem = { ...score, id: `${ORIGIN}#other`, name: 'Other' }
    expect(describeInstall(model([{ ...score, icon }, other])).question).not.toHaveProperty('icon')
  })
})

describe('the row for the USB devices of an Account', () => {
  const ledger: PromptItem = {
    id: 'https://ledger.example#ledger',
    name: 'Ledger Account',
    type: 'account',
    grants: [
      { id: 'account', risk: 10, words: 'Holds your keys and signs for you', optional: false },
      { id: 'capability:devices.hid', risk: 8, words: 'Use USB devices that match: Ledger (vendor 2c97)', optional: false, own: true, capability: 'devices.hid', detail: HID_DETAIL }
    ],
    uses: [],
    titles: {},
    conformance: undefined
  }

  it('is its own sentence with the USB icon, required, and what a device is asked', () => {
    const { question } = describeInstall(model([ledger]))
    const row = question.choices?.[1]
    expect(row).toMatchObject({ icon: 'devices.hid', message: 'Use USB devices that match: Ledger (vendor 2c97)', fixed: true, tag: 'Required' })
    expect(row?.detail).toContain('You pick the device when the Account asks')
  })

  it('is in the answer as a grant that is on, the row the ledger is written from', () => {
    const answer = readInstallAnswer(describeInstall(model([ledger])), pressed(ADD_TO_BROWSER, []))
    expect(answer).toMatchObject({ accepted: true, items: [{ grants: [{ id: 'account', on: true }, { id: 'capability:devices.hid', on: true }] }] })
  })
})

describe('the row for the camera of an Account', () => {
  const signer: PromptItem = {
    id: 'https://signer.example#signer',
    name: 'Signer Account',
    type: 'account',
    grants: [
      { id: 'account', risk: 10, words: 'Holds your keys and signs for you', optional: false },
      { id: 'capability:media.camera', risk: 5, words: 'Use the camera in its panel', optional: false, own: true, capability: 'media.camera', detail: CAMERA_DETAIL }
    ],
    uses: [],
    titles: {},
    conformance: undefined
  }

  it('is its own sentence with the camera icon, required, and where the camera can be used', () => {
    const { question } = describeInstall(model([signer]))
    const row = question.choices?.[1]
    expect(row).toMatchObject({ icon: 'media.camera', message: 'Use the camera in its panel', fixed: true, tag: 'Required' })
    expect(row?.detail).toBe('Only the panel you see in a signing sheet or in the Account\'s setup can use it. This Account reaches no network.')
  })

  it('is in the answer as a grant that is on, the row the ledger is written from', () => {
    const answer = readInstallAnswer(describeInstall(model([signer])), pressed(ADD_TO_BROWSER, []))
    expect(answer).toMatchObject({ accepted: true, items: [{ grants: [{ id: 'account', on: true }, { id: 'capability:media.camera', on: true }] }] })
  })
})

describe('the question of a third-party Account', () => {
  const account: PromptItem = {
    id: 'https://acct.example#acct',
    name: 'Test account',
    type: 'account',
    grants: [{ id: 'account', risk: 10, words: 'Holds your keys and signs for you', optional: false, detail: 'Orivon cannot stop an Account from signing without asking.' }],
    uses: [{
      code: 'BTC_NET_0_1',
      optional: false,
      why: 'to reach its keys',
      defined: true,
      official: true,
      reachesKeys: false,
      groups: [{ id: 'read', words: 'Read the Bitcoin network', risk: 2, section: 'read', reach: 'free' }],
      flags: [],
      answeredBy: []
    }],
    titles: { BTC_NET_0_1: 'Bitcoin network' },
    conformance: undefined
  }

  it('is severe, with the sentence that the browser cannot stop an Account from signing, and presses twice to add', () => {
    const { question } = describeInstall(model([account]))
    expect(question.choices?.[0]).toMatchObject({ message: 'Account: holds your keys and signs for you', detail: 'Orivon cannot stop an Account from signing without asking.', risk: 'severe', fixed: true })
    expect(question.doublePressWhenRisky).toEqual([ADD_TO_BROWSER])
  })

  it('names the transport its keys are reached through, with the title of its code', () => {
    const { question } = describeInstall(model([account]))
    expect(question.choices?.[1]?.message).toBe('Reaches its keys through BTC_NET_0_1 (Bitcoin network)')
  })

  it('grants the transport it names when Add to browser is pressed', () => {
    const content = describeInstall(model([account]))
    expect(readInstallAnswer(content, pressed(ADD_TO_BROWSER, []))).toMatchObject({ accepted: true, items: [{ uses: [{ code: 'BTC_NET_0_1', groups: ['read'] }] }] })
  })
})

describe('the question of a third-party Crypto', () => {
  const crypto: PromptItem = {
    id: 'https://crypto.example#test-nostr',
    name: 'Test Nostr',
    type: 'crypto',
    grants: [{ id: 'crypto', risk: 8, words: 'Answers NOSTR_0_1 for every site: builds what your account signs', optional: false, own: true }],
    uses: [],
    titles: {},
    conformance: undefined
  }

  it('says what the Crypto answers for every site as a sentence of its own, at a high level, with no type before it', () => {
    const { question } = describeInstall(model([crypto]))
    expect(question.choices?.[0]).toMatchObject({ message: 'Answers NOSTR_0_1 for every site: builds what your account signs', risk: 'high', fixed: true })
  })

  it('keeps the type before the words of a grant that is not a sentence of its own', () => {
    const list: PromptItem = { ...crypto, type: 'address-list', grants: [{ id: 'address-list', risk: 5, words: 'Chooses the addresses your sites see', optional: false }] }
    expect(describeInstall(model([list])).question.choices?.[0]?.message).toBe('Address list: chooses the addresses your sites see')
  })
})

describe('the connection of a network node', () => {
  const node: PromptItem = { ...score, id: `${ORIGIN}#node`, name: 'Open node', type: 'network-node', grants: [], uses: [], conformance: undefined }

  it('says the integration level of the node, by whom, beside the tests', () => {
    const facts = describeInstall(model([{ ...node, connection: { level: 2, by: 'Attila' }, conformance: { passed: 2, answered: 0, ran: 2, skipped: 4, failed: [] } }])).question.facts
    expect(facts).toEqual(['Web3 Score: L3 by Attila', 'Checked: 2 tests passed', 'Integration: L2 by Attila', 'Uses from your browser: none'])
  })

  it('says Not rated for a node nobody rated, which is no level', () => {
    expect(describeInstall(model([{ ...node, connection: 'not rated' }])).question.facts).toContain('Integration: Not rated')
  })

  it('says nothing of connection for an integration that is not a node, or when it was not asked', () => {
    expect(describeInstall(model([score])).question.facts).toEqual(['Web3 Score: L3 by Attila', 'Uses from your browser: none'])
    expect(describeInstall(model([node])).question.facts?.some((fact) => fact.startsWith('Integration'))).toBe(false)
  })

  it('names each node in the one line when several nodes are added at once, so the facts stay within their limit', () => {
    const other: PromptItem = { ...node, id: `${ORIGIN}#other`, name: 'Other node', connection: 'not rated' }
    const facts = describeInstall(model([{ ...node, connection: { level: 4, by: 'Orivon' } }, other])).question.facts
    expect(facts).toContain('Integration: Open node L4 by Orivon, Other node Not rated')
  })

  it('keeps the connection and the line about softened risk through the panel\'s limit on facts, as the line that says nothing is used goes first', () => {
    const risky: PromptItem = { ...node, grants: [{ id: 'network-node', risk: 7, words: 'Answers your Ethereum questions', optional: false }], connection: 'not rated', conformance: { passed: 2, answered: 0, ran: 2, skipped: 4, failed: [] } }
    const shown = normaliseSpec(describeInstall(model([risky], { level: 4, by: 'Attila' }, 4)).question).facts ?? []
    expect(shown).toHaveLength(MAX_FACTS)
    expect(shown.some((fact) => fact.startsWith('Integration'))).toBe(true)
    expect(shown.some((fact) => fact.startsWith('Shown as Medium'))).toBe(true)
  })

  it('survives the panel\'s own cleaning whole', () => {
    const question = describeInstall(model([{ ...node, connection: { level: 1, by: 'Attila' } }])).question
    expect(normaliseSpec(question).facts).toEqual(question.facts)
  })
})

describe('the rows for what an integration uses', () => {
  const item: PromptItem = { ...score, grants: score.grants.slice(0, 1), uses: [ethRead, ipfsStore], titles: { ETH_NET_0_1_READONLY: 'Ethereum network', IPFS_0_1: 'IPFS' } }
  const { question, rows } = describeInstall(model([item]))

  it('names a plain read by what it reads and who answers it, with the code beside a required row', () => {
    expect(question.choices?.[1]).toEqual({
      id: 'r1', icon: 'code-network', message: 'Ethereum network (read) · answered by Helios', risk: 'low', fixed: true, tag: 'Required',
      detail: 'ETH_NET_0_1_READONLY\nRead your Ethereum balances\nAnswered by Helios (this computer)\nAttila Score says: "to read balances"'
    })
  })

  it('names a group that can carry data out by what it can do, a switch on for an optional use', () => {
    expect(question.choices?.slice(2).map((choice) => [choice.message, choice.risk, choice.on, choice.tag])).toEqual([
      ['Can send what it sees out through IPFS reads', 'low', true, 'IPFS_0_1'],
      ['Can send data out through IPFS (add)', 'medium', true, 'IPFS_0_1']
    ])
    expect(rows).toHaveLength(4)
  })

  it('does not say it uses nothing', () => {
    expect(question.facts).not.toContain('Uses from your browser: none')
  })

  it('makes the button that adds a double press while a high row is on, and a single press otherwise', () => {
    expect(liveDoublePress(question, undefined)).toEqual([])
    const risky: PlannedUse = { ...ipfsStore, groups: [{ ...ipfsStore.groups[1] as PlannedUse['groups'][number], risk: 8 }] }
    const high = describeInstall(model([{ ...item, uses: [risky] }])).question
    expect(liveDoublePress(high, undefined)).toEqual([ADD_TO_BROWSER])
    expect(liveDoublePress(high, new Set(['r0']))).toEqual([])
  })

  it('shows a row for a code this browser does not describe, and grants nothing for it', () => {
    const unknown: PlannedUse = { ...ethRead, code: 'TRADE_0_1@site.example', defined: false, groups: [], answeredBy: [] }
    const unknownContent = describeInstall(model([{ ...item, uses: [unknown] }]))
    expect(unknownContent.question.choices?.[1]?.message).toBe('Uses TRADE_0_1@site.example, a standard this browser does not describe')
    const answer = readInstallAnswer(unknownContent, pressed(ADD_TO_BROWSER, ['r1']))
    expect(answer).toMatchObject({ accepted: true, items: [{ uses: [] }] })
  })
})

describe('softening by the site\'s score', () => {
  it('shows a high row as medium when the site is rated Level 4, and says so', () => {
    const high: PromptItem = { ...score, grants: [{ id: 'dashboard', risk: 8, words: 'Replaces your new tab page', optional: false }], type: 'dashboard' }
    const plain = describeInstall(model([high], { level: 3, by: 'Attila' }, 3)).question
    expect(plain.choices?.[0]?.risk).toBe('high')
    const softened = describeInstall(model([high], { level: 4, by: 'Attila' }, 4)).question
    expect(softened.choices?.[0]?.risk).toBe('medium')
    expect(softened.facts).toContain('Shown as Medium because Attila rates https://score.example Level 4.')
  })
})

describe('a provider\'s warning about the site', () => {
  const high: PromptItem = { ...score, grants: [{ id: 'dashboard', risk: 8, words: 'Replaces your new tab page', optional: false }], type: 'dashboard' }
  const warned = (warnings: NonNullable<PromptModel['score']['warnings']>): PromptModel => ({ origin: ORIGIN, score: { level: 4, badge: { level: 4, by: 'Attila' }, warnings }, items: [high] })

  it('is the first fact, in the words of "Warning from <provider>: <kind>"', () => {
    const { question } = describeInstall(warned([{ by: 'Kann', kind: 'phishing' }]))
    expect(question.facts?.[0]).toBe('Warning from Kann: phishing')
    expect(question.facts?.[1]).toBe('Web3 Score: L4 by Attila')
    expect(normaliseSpec(question).facts?.[0]).toBe('Warning from Kann: phishing')
  })

  it('counts the others in one line, so the facts keep room', () => {
    const { question } = describeInstall(warned([{ by: 'Kann', kind: 'phishing' }, { by: 'Kann', kind: 'drainer' }, { by: 'Mira', kind: 'malware' }]))
    expect(question.facts?.filter((fact) => fact.startsWith('Warning from'))).toEqual(['Warning from Kann: phishing (+2 more)'])
  })

  it('never softens a row, whatever level the site is rated', () => {
    const { question } = describeInstall(warned([{ by: 'Kann', kind: 'drainer' }]))
    expect(question.choices?.[0]?.risk).toBe('high')
    expect(question.facts?.some((fact) => fact.startsWith('Shown as Medium'))).toBe(false)
  })

  it('adds nothing when no provider warns', () => {
    expect(describeInstall(model([score])).question.facts?.some((fact) => fact.startsWith('Warning from'))).toBe(false)
    expect(describeInstall(warned([])).question.facts?.some((fact) => fact.startsWith('Warning from'))).toBe(false)
  })
})

describe('several integrations of one site', () => {
  const second: PromptItem = { ...score, id: `${ORIGIN}#second`, name: 'Second', type: 'catalogue', grants: [{ id: 'catalogue', risk: 2, words: 'Suggests integrations to your browser', optional: false }] }
  const content = describeInstall(model([score, second]))

  it('asks once for all, and puts the name of each integration on its rows', () => {
    expect(content.question.title).toBe('Add 2 integrations from https://score.example to your browser?')
    expect(content.question.choices?.map((choice) => choice.detail)).toEqual(['Attila Score', 'Attila Score', 'Second'])
  })

  it('reads the answer for each', () => {
    const answer = readInstallAnswer(content, pressed(ADD_TO_BROWSER, ['r0', 'r2']))
    expect(answer).toEqual({
      accepted: true,
      items: [
        { id: `${ORIGIN}#score`, grants: [{ id: 'web3-score', risk: 6, optional: false, on: true }, { id: 'background', risk: 6, optional: true, on: false }], uses: [] },
        { id: `${ORIGIN}#second`, grants: [{ id: 'catalogue', risk: 2, optional: false, on: true }], uses: [] }
      ]
    })
  })
})

describe('the answer', () => {
  const item: PromptItem = { ...score, uses: [ethRead, ipfsStore], titles: {} }
  const content = describeInstall(model([item]))
  const ids = content.question.choices?.map((choice) => choice.id) ?? []

  it('adds nothing for Cancel, for a way out of the panel and for a press the person never made', () => {
    expect(readInstallAnswer(content, pressed(CANCEL, ids))).toEqual({ accepted: false })
    expect(readInstallAnswer(content, { response: ADD_TO_BROWSER, checkboxChecked: false })).toEqual({ accepted: false })
    expect(readInstallAnswer(content, { response: CANCEL, checkboxChecked: false })).toEqual({ accepted: false })
    expect(readInstallAnswer(content, pressed(7, ids))).toEqual({ accepted: false })
  })

  it('grants every row left on, and keeps an optional row that was switched off off', () => {
    const answer = readInstallAnswer(content, pressed(ADD_TO_BROWSER, ['r0', 'r2', 'r3', 'r4']))
    expect(answer).toEqual({
      accepted: true,
      items: [{
        id: item.id,
        grants: [{ id: 'web3-score', risk: 6, optional: false, on: true }, { id: 'background', risk: 6, optional: true, on: false }],
        uses: [{ code: 'ETH_NET_0_1_READONLY', groups: ['read'] }, { code: 'IPFS_0_1', groups: ['read', 'store'] }]
      }]
    })
  })

  it('grants a required row though the answer does not list it, and a use whose switch was left off nothing', () => {
    const answer = readInstallAnswer(content, pressed(ADD_TO_BROWSER, []))
    expect(answer).toMatchObject({ accepted: true, items: [{ grants: [{ id: 'web3-score', on: true }, { id: 'background', on: false }], uses: [{ code: 'ETH_NET_0_1_READONLY', groups: ['read'] }] }] })
  })

  it('grants the one group of an optional use the person left on', () => {
    const answer = readInstallAnswer(content, pressed(ADD_TO_BROWSER, ['r4']))
    expect(answer).toMatchObject({ accepted: true, items: [{ uses: [{ code: 'ETH_NET_0_1_READONLY' }, { code: 'IPFS_0_1', groups: ['store'] }] }] })
  })
})

describe('the line about sharing resources', () => {
  const node: PromptItem = {
    ...score,
    name: 'Seed node',
    type: 'network-node',
    grants: [
      { id: 'network-node', risk: 5, words: 'Connects to the network on its own', optional: false },
      { id: 'share', risk: 4, words: 'Shares your bandwidth and storage with the network', optional: false }
    ]
  }
  const content = describeInstall(model([node]))

  it('is a fixed line of its own, in its own words and at the risk of its group, with no switch', () => {
    expect(content.question.choices).toEqual([
      { id: 'r0', icon: 'code-network', message: 'Network node: connects to the network on its own', risk: 'medium', fixed: true, tag: 'Required' },
      { id: 'r1', icon: 'code-network', message: 'Shares your bandwidth and storage with the network', risk: 'medium', fixed: true, tag: 'Required' }
    ])
  })

  it('is part of what is granted, since nothing is left to switch', () => {
    const answer = readInstallAnswer(content, pressed(ADD_TO_BROWSER, []))
    expect(answer.accepted && answer.items[0]?.grants).toMatchObject([{ id: 'network-node', on: true }, { id: 'share', on: true }])
  })
})

describe('what fits in one question', () => {
  const many: PromptItem = { ...score, grants: [], uses: Array.from({ length: 5 }, (_, n) => ({ ...ipfsStore, code: `COIN${String(n)}_0_1`.replace(/\d/, (digit) => 'ABCDE'[Number(digit)] ?? 'X') })) }

  it('counts a row for each group of each use, up to what one question can hold', () => {
    expect(fits([many])).toBe(true)
    expect(fits([many, { ...many, id: 'b' }, { ...many, id: 'c' }])).toBe(true)
    expect(fits([many, { ...many, id: 'b' }, { ...many, id: 'c' }, { ...many, id: 'd' }])).toBe(false)
  })

  it('does not fit an item alone that has more rows than a question holds', () => {
    expect(fits([{ ...many, uses: Array.from({ length: 20 }, () => ipfsStore) }])).toBe(false)
  })
})

describe('a server a protocol reaches', () => {
  const server = 'rpc.mainnet.ethstorage.io:9545'
  const protocol: PromptItem = {
    id: 'https://proto.example#web3',
    name: 'web3 pages',
    type: 'protocol',
    grants: [
      { id: 'protocol', risk: 6, words: 'Serves the pages of web3:// addresses in your browser, with no check by Orivon of what it sends', optional: false },
      { id: `net:${server}`, risk: 5, words: `Connects to ${server}`, optional: true, startsOff: true, own: true, detail: 'Off until you turn it on. web3 pages says: "Fetches files kept in EthStorage."' },
      { id: 'net:index.example:443', risk: 5, words: 'Connects to index.example:443', optional: false, own: true, detail: 'web3 pages says: "Lists names."' }
    ],
    uses: [],
    titles: {},
    conformance: undefined
  }

  it('is drawn as a sentence of its own, off with the words of why it is off, and a required one is fixed', () => {
    const { question } = describeInstall(model([protocol]))
    const rows = question.choices ?? []
    expect(rows.map((row) => row.message)).toEqual([
      'Protocol: serves the pages of web3:// addresses in your browser, with no check by Orivon of what it sends',
      `Connects to ${server}`,
      'Connects to index.example:443'
    ])
    expect(rows[1]).toMatchObject({ detail: 'Off until you turn it on. web3 pages says: "Fetches files kept in EthStorage."' })
    expect(rows[1]?.on).toBeUndefined()
    expect(rows[1]?.fixed).toBeUndefined()
    expect(rows[2]).toMatchObject({ detail: 'web3 pages says: "Lists names."', fixed: true, tag: 'Required' })
  })

  it('is granted off when the person adds the integration and leaves it alone, and on only when they turned it on', () => {
    const content = describeInstall(model([protocol]))
    const left = readInstallAnswer(content, pressed(ADD_TO_BROWSER, []))
    expect(left).toMatchObject({ accepted: true, items: [{ grants: [{ id: 'protocol', on: true }, { id: `net:${server}`, optional: true, on: false }, { id: 'net:index.example:443', optional: false, on: true }] }] })
    const turned = readInstallAnswer(content, pressed(ADD_TO_BROWSER, ['r1']))
    expect(turned).toMatchObject({ accepted: true, items: [{ grants: [{ id: 'protocol', on: true }, { id: `net:${server}`, on: true }, { id: 'net:index.example:443', on: true }] }] })
  })
})

describe('the row of a capability kind', () => {
  it('is drawn required, in its own words as one sentence, with the mark of the kind a site\'s prompt draws', () => {
    const kinded: PromptItem = { ...score, grants: [...score.grants, { id: 'capability:secrets', risk: 8, words: 'Keeps secrets for itself', optional: false, own: true, capability: 'secrets' }] }
    const rows = describeInstall(model([kinded])).question.choices ?? []
    expect(rows[2]).toMatchObject({ icon: 'secrets', message: 'Keeps secrets for itself', fixed: true, tag: 'Required' })
    expect(rows[2]?.detail).toBeUndefined()
  })
})
