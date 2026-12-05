// What a link of a scheme does when the person has chosen no app for it: the browser asks. A scheme has a second built-in row,
// 'Don't open through Orivon', which is the active row while the person has links go straight to the system's app. One row of each
// for every scheme, so an app chosen for the scheme takes the active place and the built-in rows stay one click back ('Back to the built-in').
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { SYSTEM_LINK_ROW_PREFIX } from '../../../integrations/registry-model.js'
import { LINK_SCHEMES } from '../../../standards/link-schemes/index.js'
import type { BuiltinEnv } from './index.js'

export const ASK_EACH_TIME = 'Ask each time'
export const DONT_OPEN_THROUGH_ORIVON = "Don't open through Orivon"

/** The schemes every start gives rows: those with a link-scheme file (`src/standards/link-schemes/`), in the order the Link schemes page lists them. */
export const ROUTED_SCHEMES: readonly string[] = LINK_SCHEMES.map((file) => file.scheme)

/** `builtin:ask-<scheme>`, with a `+` or `.` of the scheme written as a hyphen, which a built-in's id may hold. */
export const askEachTimeId = (scheme: string): string => `builtin:ask-${scheme.replace(/[+.]/gu, '-')}`

export const askEachTimeRow = (scheme: string): NewBuiltIn =>
  ({ builtIn: true, id: askEachTimeId(scheme), type: 'link-scheme', key: scheme, name: ASK_EACH_TIME, installedAt: 0 })

/** `builtin:system-<scheme>`, spelled as `askEachTimeId` spells it. */
export const systemRowId = (scheme: string): string => `${SYSTEM_LINK_ROW_PREFIX}${scheme.replace(/[+.]/gu, '-')}`

/** The row that is active while links of the scheme go straight to the system's app: it never comes first in its key, so the way back never lands on it, and a private window starts without it (`allowedInPrivateWindows`). */
export const systemRow = (scheme: string): NewBuiltIn =>
  ({ builtIn: true, id: systemRowId(scheme), type: 'link-scheme', key: scheme, name: DONT_OPEN_THROUGH_ORIVON, installedAt: 0 })

/** The built-in rows a scheme's key starts with, the one active at the first start first. */
const rowsOf = (scheme: string): readonly NewBuiltIn[] => [askEachTimeRow(scheme), systemRow(scheme)]

/** A row for each routed scheme, and for any other scheme the registry already holds a row for, so a scheme an app was chosen for is asked about again once the app is taken away. */
export const linkSchemesSource = (env: BuiltinEnv): readonly NewBuiltIn[] =>
  [...new Set([...ROUTED_SCHEMES, ...(env.linkSchemes?.() ?? [])])].flatMap(rowsOf)
