// The name a model calls a function of a code by, and the words the panel shows for it. The name is made from the code and the function alone, so
// two codes can never meet in one name, and it fits the character set and length a model API allows for a tool.
import { parseStandardCode } from '../../../../broker/policy/standard-code.js'
import { IDENTIFIER } from '../../../../standards/type-spec.js'

/** The longest a tool name may be, and the characters it may hold: the rule the model APIs share. */
export const MAX_TOOL_NAME_CHARS = 64
export const TOOL_NAME_FORM = /^[A-Za-z0-9_-]{1,64}$/

/** Between the code and the function. A code never holds two underscores in a row, and nothing below turns a character into one. */
const SEPARATOR = '__'
const PLAIN = /[A-Za-z0-9_]/
const ESCAPE = /-([0-9a-f]{2})-/g

/** A code with every character outside letters, digits and `_` written as `-` and its two hexadecimal digits and `-`, so the text can be read back. */
function escapeCode (code: string): string {
  return [...code].map((char) => PLAIN.test(char) ? char : `-${char.charCodeAt(0).toString(16).padStart(2, '0')}-`).join('')
}

const unescapeCode = (text: string): string => text.replace(ESCAPE, (_all, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))

/** The name of the tool the model declares its plan with. */
export const PLAN_TOOL = 'plan'

/** The tool name for `fn` of `code`, or null when it would not fit a model API's rule (a function is then left out). */
export function toolNameOf (code: string, fn: string): string | null {
  const name = `${escapeCode(code)}${SEPARATOR}${fn}`
  return IDENTIFIER.test(fn) && TOOL_NAME_FORM.test(name) ? name : null
}

export interface CodeCallName {
  readonly code: string
  readonly fn: string
}

/** The code and function a tool name was made from, or null for any other name (a tool of the workspace, or one the model made up). */
export function parseToolName (name: string): CodeCallName | null {
  const at = name.indexOf(SEPARATOR)
  if (at < 1 || !TOOL_NAME_FORM.test(name)) return null
  const code = unescapeCode(name.slice(0, at))
  const fn = name.slice(at + SEPARATOR.length)
  return fn === '' || parseStandardCode(code) === null || toolNameOf(code, fn) !== name ? null : { code, fn }
}

/** What the panel and the words of a limit call a tool: `CODE function` for a call of a code, the name as it is for any other. */
export function callLabel (name: string): string {
  const parsed = parseToolName(name)
  return parsed === null ? name : `${parsed.code} ${parsed.fn}`
}
