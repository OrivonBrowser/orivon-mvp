import { describe, expect, it, vi } from 'vitest'
import { groupLabelFor, NAV_ICON } from '../settings/nav.js'
import type { Row } from '../settings/model.js'
import { searchRows } from '../settings/search.js'
import { sectionsFor } from '../settings/sections/index.js'
import { report } from '../settings/sections/report.js'
import { SettingsState } from '../settings/state.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { bugIcon } from '../shared/icons.js'

function stateWith (keys: readonly string[] | null | undefined): { state: SettingsState, request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(async () => await Promise.resolve(undefined))
  const state = new SettingsState({ request, onEvent: () => () => {} } as unknown as OrivonInternal)
  if (keys !== undefined) state.shortcuts.rows = [{ id: 'report.open', label: 'Report a problem…', category: 'window', keys, isDefault: true, aliases: [] }]
  return { state, request }
}

const row = (id: string): Row => report.rows.find((candidate) => candidate.id === id) as Row

describe('the Report a problem section', () => {
  it('is listed in the Advanced group right after About, with the bug icon', () => {
    const ids = sectionsFor(stateWith(['Alt', 'Shift', 'I']).state).map((section) => section.id)
    expect(ids.slice(-2)).toEqual(['about', 'report'])
    expect(NAV_ICON['report']).toBe(bugIcon)
    expect(groupLabelFor(report, { id: 'about', title: 'About', rows: [] })).toBeNull()
  })

  it('is found by search for bug, crash, feedback, support, help, problem, issue and report', () => {
    const sections = [report]
    for (const word of ['bug', 'crash', 'feedback', 'support', 'help', 'problem', 'issue', 'report']) {
      expect(searchRows(sections, word, () => true)[0]?.row.id, word).toBe('report-open')
    }
  })

  it('opens the report form from its button, and says nothing is sent until Send', async () => {
    const { state, request } = stateWith(null)
    const open = row('report-open')
    expect(open.control).toMatchObject({ type: 'action', label: 'Open the report form' })
    expect(open.help).toContain('Nothing is sent until you press Send.')
    if (open.control.type !== 'action') throw new Error('the row is an action')
    await open.control.run(state)
    expect(request).toHaveBeenCalledWith('pages', { type: 'open', page: 'report' })
  })

  it('shows the keys of the shortcut that opens the form, and no row once they are cleared', () => {
    const shortcut = row('report-shortcut')
    expect(shortcut.control).toMatchObject({ type: 'info', keys: true })
    const keyed = stateWith(['Alt', 'Shift', 'I']).state
    expect(shortcut.visible?.(keyed)).toBe(true)
    if (shortcut.control.type !== 'info') throw new Error('the row is info')
    expect(shortcut.control.text(keyed)).toBe('Alt+Shift+I')
    expect(shortcut.visible?.(stateWith(null).state)).toBe(false)
    expect(shortcut.visible?.(stateWith(undefined).state)).toBe(false)
  })
})
