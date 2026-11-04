import type { Section } from '../model.js'
import type { SettingsState } from '../state.js'

/** The keys of the command that opens the report form, or null when the person has cleared them. */
const reportKeys = (state: SettingsState): readonly string[] | null => state.shortcuts.rows.find((row) => row.id === 'report.open')?.keys ?? null

export const report: Section = {
  id: 'report',
  title: 'Report a problem',
  rows: [
    {
      id: 'report-open',
      label: 'Report a problem',
      help: 'You describe what went wrong and see exactly what the report holds before anything leaves. Nothing is sent until you press Send.',
      keywords: ['bug', 'crash', 'feedback', 'support', 'help', 'problem', 'issue', 'report'],
      control: { type: 'action', label: 'Open the report form', run: async (state) => { await state.openPage('report') } }
    },
    {
      id: 'report-shortcut',
      label: 'Shortcut',
      keywords: ['bug', 'report', 'keyboard', 'keys', 'hotkey'],
      control: { type: 'info', keys: true, text: (state) => reportKeys(state)?.join('+') ?? '' },
      visible: (state) => reportKeys(state) !== null
    }
  ]
}
