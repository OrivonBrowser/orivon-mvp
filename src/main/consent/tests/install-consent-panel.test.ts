import { describe, expect, it } from 'vitest'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'
import { buildSiteInfo } from '../../permissions/site-info.js'
import type { CodeGrantPlan, PlanCode, PlanGroup } from '../../../broker/use-contracts.js'
import { MAX_CHOICES } from '../../shell/question/question-spec.js'
import type { CodeFacts } from '../code-grant-words.js'
import { describeInstallPanel, installConsentQuestion, KEEP_OFFLINE_LINE, TOGETHER_NOTE } from '../install-consent-panel.js'

const ORIGIN = 'https://app.example'
const MANIFEST = manifestWith({ net: { https: { connect: ['a.example:443'] }, tcp: { connect: ['*:*'] } }, fs: { quotaBytes: 4096 } })

describe('describeInstallPanel', () => {
  it('has one row per capability being decided, in the order given, with the words of the key popup', () => {
    const panel = describeInstallPanel(ORIGIN, MANIFEST, ['fs', 'https.connect', 'tcp.connect'])
    expect(panel.rows.map((row) => row.capability)).toEqual(['fs', 'https.connect', 'tcp.connect'])
    const info = buildSiteInfo(ORIGIN, MANIFEST, [], [], true)
    for (const row of panel.rows) {
      const popup = info.capabilityRows.find((candidate) => candidate.capability === row.capability)
      expect(popup, row.capability).toBeDefined()
      expect({ message: row.message, warning: row.warning }, row.capability).toEqual({ message: popup?.message, warning: popup?.warning })
    }
  })

  it('carries what a grant reaches beyond its headline, so the person is told as the whole-set dialogs tell them', () => {
    const rows = describeInstallPanel(ORIGIN, MANIFEST, ['fs', 'tcp.connect']).rows
    expect(rows.find((row) => row.capability === 'fs')?.explanation).toBeUndefined()
    expect(rows.find((row) => row.capability === 'tcp.connect')?.explanation).toEqual(expect.stringMatching(/\S/))
  })

  it('shows only the capabilities it is given, so what is held or refused already is not a row', () => {
    expect(describeInstallPanel(ORIGIN, MANIFEST, ['fs']).rows.map((row) => row.capability)).toEqual(['fs'])
  })

  it('warns when any row is unlimited, and not otherwise', () => {
    expect(describeInstallPanel(ORIGIN, MANIFEST, ['fs', 'tcp.connect']).warning).toBe(true)
    expect(describeInstallPanel(ORIGIN, MANIFEST, ['fs', 'https.connect']).warning).toBe(false)
  })

  it('ADR-0037: at Level 4 no row and no panel warns', () => {
    const panel = describeInstallPanel(ORIGIN, MANIFEST, ['fs', 'tcp.connect'], 4)
    expect(panel.warning).toBe(false)
    expect(panel.rows.some((row) => row.warning)).toBe(false)
  })

  it('gives each row the level the risk table says for what it would grant', () => {
    const rows = describeInstallPanel(ORIGIN, MANIFEST, ['fs', 'https.connect', 'tcp.connect']).rows
    expect(rows.map((row) => [row.capability, row.risk, row.softened])).toEqual([['fs', 'low', false], ['https.connect', 'low', false], ['tcp.connect', 'high', false]])
  })

  it('shows a high row as medium and says it was softened at Level 4, and leaves the others alone', () => {
    const rows = describeInstallPanel(ORIGIN, MANIFEST, ['fs', 'tcp.connect'], 4).rows
    expect(rows.map((row) => [row.capability, row.risk, row.softened])).toEqual([['fs', 'low', false], ['tcp.connect', 'medium', true]])
    expect(describeInstallPanel(ORIGIN, MANIFEST, ['tcp.connect'], 3).rows[0]).toMatchObject({ risk: 'high', softened: false })
  })

  it('puts the claimed name first and the address last in the detail, with the extensions line between', () => {
    const lines = describeInstallPanel(ORIGIN, MANIFEST, ['fs'], undefined, ['Ad Blocker']).detail.split('\n')
    expect(lines[0]).toMatch(/^Claims to be "/)
    expect(lines.at(-1)).toBe(ORIGIN)
    expect(lines.some((line) => line.startsWith('Extensions that can also act on this site: Ad Blocker'))).toBe(true)
  })

  it('says in the detail that allowing anything keeps the site offline, just before the address', () => {
    const panel = describeInstallPanel(ORIGIN, MANIFEST, ['fs'])
    expect(panel.message).toBe('This Web3site wants to:')
    expect(KEEP_OFFLINE_LINE).toBe('If you allow anything, Orivon keeps it offline: its checked files stay on this computer.')
    expect(panel.detail.split('\n').slice(-2)).toEqual([KEEP_OFFLINE_LINE, ORIGIN])
  })

  it('leaves the keep-offline line out when nothing will be kept offline', () => {
    expect(describeInstallPanel(ORIGIN, MANIFEST, ['fs'], undefined, [], false).detail).not.toContain(KEEP_OFFLINE_LINE)
  })

  it('carries the together line for an all-or-nothing app and none for a per-capability one', () => {
    expect(describeInstallPanel(ORIGIN, MANIFEST, ['fs']).note).toBe(TOGETHER_NOTE)
    expect(describeInstallPanel(ORIGIN, { ...MANIFEST, consentGranularity: 'per-capability' }, ['fs']).note).toBeUndefined()
  })
})

describe('describeInstallPanel with declared codes', () => {
  const group = (id: string, risk: number): PlanGroup => ({ id, words: `words of ${id}`, risk, section: 'read', alreadyGranted: false })
  const code = (name: string, groups: PlanGroup[]): PlanCode => ({ code: name, known: groups.length > 0, groups, declined: false })
  const plan = (...codes: PlanCode[]): CodeGrantPlan => ({ origin: ORIGIN, codes, unasked: true })
  const NET: CodeFacts = { title: 'Ethereum network', icon: 'code-network', learns: { read: 'what it asks about', broadcast: 'what you send' }, answeredBy: { read: { name: 'Helios', where: 'this computer', connection: { level: 2, by: 'Orivon' } } } }
  const facts = (name: string): CodeFacts | undefined => name === 'ETH_NET_0_1' ? NET : undefined
  const codes = (...entries: PlanCode[]): { plan: CodeGrantPlan, factsOf: typeof facts } => ({ plan: plan(...entries), factsOf: facts })
  const NET_CODE = code('ETH_NET_0_1', [group('read', 2), group('broadcast', 8)])
  const closed = { level: undefined, badge: undefined }

  it('adds a row for each group of each declared code after the capability rows, and none without a declaration', () => {
    const panel = describeInstallPanel(ORIGIN, MANIFEST, ['fs'], undefined, [], true, codes(NET_CODE))
    expect(panel.rows.map((row) => row.capability)).toEqual(['fs'])
    expect(panel.codeRows.map((row) => [row.code, row.group, row.choice.id, row.choice.tag, row.risk])).toEqual([['ETH_NET_0_1', 'read', 'use0', 'ETH_NET_0_1', 'low'], ['ETH_NET_0_1', 'broadcast', 'use1', 'ETH_NET_0_1', 'high']])
    expect(describeInstallPanel(ORIGIN, MANIFEST, ['fs']).codeRows).toEqual([])
  })

  it('shows a declared code a Level 4 site is softened on as medium', () => {
    const panel = describeInstallPanel(ORIGIN, MANIFEST, ['fs'], 4, [], true, codes(NET_CODE))
    expect(panel.codeRows.map((row) => [row.risk, row.softened])).toEqual([['low', false], ['medium', true]])
  })

  it('draws no more rows than a question holds, capabilities first, so Grant all never answers a row nobody could see', () => {
    const many = Array.from({ length: MAX_CHOICES }, (_, i) => group(`g${String(i)}`, 2))
    const panel = describeInstallPanel(ORIGIN, MANIFEST, ['fs', 'https.connect'], undefined, [], true, codes(code('ETH_NET_0_1', many)))
    expect(panel.rows.length + panel.codeRows.length).toBe(MAX_CHOICES)
    expect(panel.codeRows).toHaveLength(MAX_CHOICES - 2)
  })

  it('has no together line when the question asks about codes alone', () => {
    const panel = describeInstallPanel(ORIGIN, MANIFEST, [], undefined, [], true, codes(NET_CODE))
    expect(panel.rows).toEqual([])
    expect(panel.note).toBeUndefined()
    expect(panel.warning).toBe(false)
  })

  describe('installConsentQuestion', () => {
    const questionOf = (declared: ReturnType<typeof codes> | undefined, capabilities: Array<'fs' | 'tcp.connect'>, softening: { level: 4 | undefined, badge: { level: 4, by: string } | undefined } = closed): ReturnType<typeof installConsentQuestion> =>
      installConsentQuestion(ORIGIN, describeInstallPanel(ORIGIN, MANIFEST, capabilities, softening.level, [], true, declared), 'detail', softening)

    it('puts the code rows after the capability rows, every switch off, with the chip, tag and who answers it', () => {
      const spec = questionOf(codes(NET_CODE), ['fs'])
      expect(spec.choices?.map((choice) => choice.id)).toEqual(['fs', 'use0', 'use1'])
      expect(spec.choices?.some((choice) => choice.on === true)).toBe(false)
      expect(spec.choices?.[1]).toMatchObject({ icon: 'code-network', message: 'words of read', tag: 'ETH_NET_0_1', risk: 'low', detail: expect.stringContaining('Answered by Helios (this computer)') })
      expect(spec).toMatchObject({ buttons: ['Grant all', 'Close'], cancelId: 1, guarded: [0, 1], doublePressWhenRisky: [1] })
    })

    it('asks for two presses on Grant all when a code row is high, as for a capability row, and names it', () => {
      expect(questionOf(codes(NET_CODE), ['fs'])).toMatchObject({ doublePress: [0], doublePressNote: 'Press Grant all twice: it grants every row, and one is high risk.' })
      expect(questionOf(codes(code('ETH_NET_0_1', [group('read', 2)])), ['fs'])).not.toHaveProperty('doublePress')
    })

    it('leads the facts with the red line when a provider warns about the site', () => {
      const warned = { level: undefined, badge: undefined, warnings: [{ by: 'Kann', kind: 'phishing' as const }] }
      const spec = installConsentQuestion(ORIGIN, describeInstallPanel(ORIGIN, MANIFEST, ['fs'], undefined, [], true, codes(NET_CODE)), 'detail', warned)
      expect(spec.facts?.[0]).toBe('Warning from Kann: phishing')
    })

    it('says the high row was softened, once, in the lines under the message, only when a code row was', () => {
      expect(questionOf(codes(NET_CODE), ['fs'], { level: 4, badge: { level: 4, by: 'Attila' } })).toMatchObject({ facts: [`Shown as Medium because Attila rates ${ORIGIN} Level 4.`] })
      expect(questionOf(codes(NET_CODE), ['fs'])).not.toHaveProperty('facts')
      expect(questionOf(undefined, ['tcp.connect'], { level: 4, badge: { level: 4, by: 'Attila' } })).not.toHaveProperty('facts')
    })

    it('says the softening once when a capability row and a code row are both softened', () => {
      const spec = questionOf(codes(NET_CODE), ['tcp.connect'], { level: 4, badge: { level: 4, by: 'Attila' } })
      const line = `Shown as Medium because Attila rates ${ORIGIN} Level 4.`
      const said = [...(spec.facts ?? []), ...(spec.choices ?? []).map((choice) => choice.detail ?? '')].filter((text) => text.includes(line))
      expect(said).toHaveLength(1)
    })

    it('has the capability rows alone for a manifest that declares no code', () => {
      const spec = questionOf(undefined, ['fs', 'tcp.connect'])
      expect(spec.choices?.map((choice) => choice.id)).toEqual(['fs', 'tcp.connect'])
      expect(spec).toMatchObject({ kind: 'consent', warning: true, message: 'This Web3site wants to:', choicesNote: TOGETHER_NOTE, doublePress: [0] })
    })
  })
})
