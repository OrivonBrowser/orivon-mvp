// The page a new tab opens with. The dashboard is exclusive, so a person's own takes its place and this stays one click back.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { ORIVON_MARK } from './marks.js'

export const NEW_TAB_ID = 'builtin:newtab'

export const dashboardSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: NEW_TAB_ID, type: 'dashboard', key: 'dashboard', name: 'Orivon new tab', icon: ORIVON_MARK, installedAt: 0 }
]
