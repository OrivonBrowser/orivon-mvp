import { describe, expect, it } from 'vitest'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'
import { buildSiteInfo } from '../../permissions/site-info.js'
import { describeInstallPanel, KEEP_OFFLINE_LINE, TOGETHER_NOTE } from '../install-consent-panel.js'

const ORIGIN = 'https://app.example'
const MANIFEST = manifestWith({ net: { https: { connect: ['a.example:443'] }, tcp: { connect: ['*:*'] } }, fs: {} })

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
