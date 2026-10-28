// What a link of a scheme does when the person has chosen no app for it: the browser asks. One row for each scheme, so an
// app chosen for the scheme takes the active place and this row stays one click back ('Back to the built-in').
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { BuiltinEnv } from './index.js'

export const ASK_EACH_TIME = 'Ask each time'

/** The schemes whose links the browser reads with a grammar of its own: they have a row at every start. */
export const ROUTED_SCHEMES: readonly string[] = ['magnet', 'bitcoin', 'nostr']

/** `builtin:ask-<scheme>`, with a `+` or `.` of the scheme written as a hyphen, which a built-in's id may hold. */
export const askEachTimeId = (scheme: string): string => `builtin:ask-${scheme.replace(/[+.]/gu, '-')}`

export const askEachTimeRow = (scheme: string): NewBuiltIn =>
  ({ builtIn: true, id: askEachTimeId(scheme), type: 'link-scheme', key: scheme, name: ASK_EACH_TIME, installedAt: 0 })

/** A row for each routed scheme, and for any other scheme the registry already holds a row for, so a scheme an app was chosen for is asked about again once the app is taken away. */
export const linkSchemesSource = (env: BuiltinEnv): readonly NewBuiltIn[] =>
  [...new Set([...ROUTED_SCHEMES, ...(env.linkSchemes?.() ?? [])])].map(askEachTimeRow)
