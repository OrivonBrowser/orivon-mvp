// What an Account's row for USB devices or for the camera says, and what the row for running a program says, in the install question and on an integration's page. The kind, its risk and the
// patterns come from the grant ledger's one table and the declaration's `capabilities`; this file only words them for an Account, whose devices
// are its own to ask for and whose camera only its panel may use. Pure.
import { parseHidPattern } from '../../broker/policy/hid-pattern.js'
import type { CapabilityKind, NativeProgram, Pattern } from '../../contracts/index.js'

/** The line under the USB row: what asking for a device is like. */
export const HID_DETAIL = 'You pick the device when the Account asks. Devices of one model that report the same serial number count as one.'

/** The line under the camera row: who can use it, and that nothing it shows can leave. */
export const CAMERA_DETAIL = 'Only the panel you see in a signing sheet or in the Account\'s setup can use it. This Account reaches no network.'

/** The words of the camera row. */
export const CAMERA_WORDS = 'Use the camera in its panel'

/** The makers a person can look up by their USB vendor id, so the row names them; any other vendor is named by its id alone. */
const USB_VENDORS: Readonly<Record<number, string>> = { 0x2c97: 'Ledger', 0x534c: 'SatoshiLabs', 0x1050: 'Yubico' }
const MAX_VENDORS_NAMED = 4

/** The words of the USB row for the filters `patterns` hold: the vendors, the one thing in a filter a person can look up. */
export function hidWords (patterns: readonly Pattern[]): string {
  const vendors = [...new Set(patterns.flatMap((pattern) => { const filter = parseHidPattern(pattern); return filter === null ? [] : [filter.vendorId] }))]
  const named = vendors.slice(0, MAX_VENDORS_NAMED).map((id) => {
    const hex = id.toString(16).padStart(4, '0')
    const maker = USB_VENDORS[id]
    return maker === undefined ? `vendor ${hex}` : `${maker} (vendor ${hex})`
  })
  const more = vendors.length > MAX_VENDORS_NAMED ? ` and ${String(vendors.length - MAX_VENDORS_NAMED)} more` : ''
  return named.length === 0 ? 'Use USB devices' : `Use USB devices that match: ${named.join(', ')}${more}`
}

/** The words and the line under them for an Account's row of `kind`, or undefined for a kind the site's words already say. */
export function accountKindWords (kind: CapabilityKind, patterns: readonly Pattern[]): { readonly words: string, readonly detail: string } | undefined {
  if (kind === 'devices.hid') return { words: hidWords(patterns), detail: HID_DETAIL }
  if (kind === 'media.camera') return { words: CAMERA_WORDS, detail: CAMERA_DETAIL }
  return undefined
}

const listed = (items: readonly string[]): string => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`

/** The words and the line under them for the row that runs a declaration's programs, by the title and the file name each states. */
export function nativeWords (programs: readonly NativeProgram[]): { readonly words: string, readonly detail: string } {
  const what = programs.length === 1 ? 'a program' : 'programs'
  const only = programs.length === 1 ? `a file named ${programs[0]?.file ?? ''} that is yours` : `files named ${listed(programs.map((program) => program.file))} that are yours`
  return { words: `Run ${listed(programs.map((program) => program.title))}, ${what} on this computer`, detail: `It runs as you, with everything you can open. Orivon starts only ${only}.` }
}
