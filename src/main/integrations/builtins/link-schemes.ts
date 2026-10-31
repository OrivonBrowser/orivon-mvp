// What a link of a scheme does when the person has chosen no app for it: the browser asks, or for a scheme whose links a
// feature of the browser takes, that feature does. One row for each scheme, so an app chosen for the scheme takes the active
// place and the built-in row stays one click back ('Back to the built-in').
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { BuiltinEnv } from './index.js'

export const ASK_EACH_TIME = 'Ask each time'

/** The row of `bitcoin:` links that opens the payment sheet; the handler is `../../scheme-routing/builtin-handlers.ts`'s. */
export const PAYMENT_SHEET_ID = 'builtin:payment-sheet'
export const PAYMENT_SHEET_NAME = 'Orivon payment sheet (built in)'

/** The schemes whose links the browser reads with a grammar of its own: they have a row at every start. */
export const ROUTED_SCHEMES: readonly string[] = ['magnet', 'bitcoin', 'nostr']

/** `builtin:ask-<scheme>`, with a `+` or `.` of the scheme written as a hyphen, which a built-in's id may hold. */
export const askEachTimeId = (scheme: string): string => `builtin:ask-${scheme.replace(/[+.]/gu, '-')}`

export const askEachTimeRow = (scheme: string): NewBuiltIn =>
  ({ builtIn: true, id: askEachTimeId(scheme), type: 'link-scheme', key: scheme, name: ASK_EACH_TIME, installedAt: 0 })

/** The built-in rows a scheme's key starts with, the one active at the first start first. */
const BUILT_INS_OF: Readonly<Record<string, readonly NewBuiltIn[]>> = {
  bitcoin: [{ builtIn: true, id: PAYMENT_SHEET_ID, type: 'link-scheme', key: 'bitcoin', name: PAYMENT_SHEET_NAME, installedAt: 0 }, askEachTimeRow('bitcoin')]
}

const rowsOf = (scheme: string): readonly NewBuiltIn[] => Object.hasOwn(BUILT_INS_OF, scheme) ? BUILT_INS_OF[scheme] as readonly NewBuiltIn[] : [askEachTimeRow(scheme)]

/** A row for each routed scheme, and for any other scheme the registry already holds a row for, so a scheme an app was chosen for is asked about again once the app is taken away. */
export const linkSchemesSource = (env: BuiltinEnv): readonly NewBuiltIn[] =>
  [...new Set([...ROUTED_SCHEMES, ...(env.linkSchemes?.() ?? [])])].flatMap(rowsOf)
