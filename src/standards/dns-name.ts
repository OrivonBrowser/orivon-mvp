// The one definition of a DNS name, read by the record codec (record-reading.ts) and re-exported from src/protocols/resolution/dns-name.ts, and the one rule for a
// name that a manifest, a declaration or a catalogue feed writes (`nameRefusal`), which every one of those readers calls.
import { isALabel } from './a-label.js'
import { RESERVED_TOP_LEVEL_DOMAINS } from './reserved-top-level-domains.js'

/** Letters, digits and inner hyphens, 1-63 per label. */
const DNS_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/
export const MAX_DNS_NAME = 253
/**
 * The most labels a written name has. Provisional: it is a cap this build chose, not a limit of DNS (a naming system may nest deeper, and a wildcard
 * resolver mints deeper names). A real name of more than nine labels that a manifest, a declaration or a feed must write would settle it.
 */
export const MAX_NAME_LABELS = 9

/** Whether `label` is one lowercase ASCII DNS label. */
export function isDnsLabel (label: string): boolean {
  return DNS_LABEL.test(label)
}

/** The labels of `name` (already lowercase) when it is at most 253 characters of two labels or more that are each a DNS label; otherwise undefined. */
function labelsOf (name: string): string[] | undefined {
  const labels = name.split('.')
  return name.length > MAX_DNS_NAME || labels.length < 2 || !labels.every(isDnsLabel) ? undefined : labels
}

/** `name` lowercased, if it is an ASCII DNS name of two labels or more; otherwise undefined. */
export function dnsName (name: string): string | undefined {
  const lower = name.toLowerCase()
  return labelsOf(lower) === undefined ? undefined : lower
}

/**
 * Why a written name is refused, as a closed word: `length` (empty, or past 253 characters), `host` (a URL parser does not read it as a host name, as an
 * invalid punycode label or a character a host cannot hold), `spelling` (it parses as another host: capitals, a scheme, a port, a path, a user, a trailing
 * dot), `labels` (fewer than two, or more than nine (provisional, see `MAX_NAME_LABELS`), or one that is empty, past 63 characters, or does not hold letters,
 * digits and inner hyphens), `number` (the last label does not start with a letter, so an IP address or a number is never a name; provisional: a name resolver
 * whose namespace starts with a digit, which an integration manifest allows, would settle it) or `reserved` (the top-level domain is one the browser keeps for
 * itself, `top`).
 */
export type NameRefusal =
  | { readonly why: 'length' | 'host' | 'spelling' | 'labels' | 'number' }
  | { readonly why: 'reserved', readonly top: string }

/**
 * The refusal of `value` as a name written in a manifest, a declaration or a feed, or undefined when it is one: lowercase ASCII labels of letters, digits
 * and inner hyphens, at most nine of them, under a top-level domain that starts with a letter and is not reserved, which a URL parser reads back as the same host
 * (the nine and the letter are provisional, as `NameRefusal` says). It refuses
 * everything the URL parser refuses, so the address bar and an install never disagree with the check, and it never repairs. Which resolver answers a name is
 * decided when it is read, as for any name.
 */
export function nameRefusal (value: string): NameRefusal | undefined {
  if (value.length === 0 || value.length > MAX_DNS_NAME) return { why: 'length' }
  let host: string
  try {
    host = new URL(`https://${value}`).hostname
  } catch {
    return { why: 'host' }
  }
  if (host !== value) return { why: 'spelling' }
  // Not every URL parser refuses an `xn--` label that stands for nothing, and the address bar's does.
  if (value.split('.').some((label) => label.startsWith('xn--') && !isALabel(label))) return { why: 'host' }
  const labels = labelsOf(value)
  if (labels === undefined || labels.length > MAX_NAME_LABELS) return { why: 'labels' }
  const top = labels[labels.length - 1] as string
  if (!/^[a-z]/.test(top)) return { why: 'number' }
  return RESERVED_TOP_LEVEL_DOMAINS.has(top) ? { why: 'reserved', top } : undefined
}
