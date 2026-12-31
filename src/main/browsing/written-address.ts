// The written form (`alice@place/x`) of an address whose host stands for a name written with a sign, for what reads a stored address back to a person.
// Text to show only: what is opened, stored or handed on stays the URL, since typing the written form searches.

import { ADDRESSES } from '../../protocols/address.js'
import { NAME_FORMS } from '../../protocols/name-forms.js'
import type { WrittenName } from '../../protocols/name-forms.js'

/** `url` as it is written, path and query included; undefined for any other address. */
export function writtenAddress (url: string): string | undefined {
  if (!NAME_FORMS.mayShow(url) || !URL.canParse(url)) return undefined
  const { protocol, port, hostname } = new URL(url)
  const named = (protocol === 'http:' || protocol === 'https:') && port === '' && NAME_FORMS.writtenOf(hostname) !== undefined
  return named ? ADDRESSES.displayUrl(url) : undefined
}

/** `writtenAddress` as a field of a row sent to a page that holds no table of the forms. */
export function shownField (url: string | undefined): { readonly shown?: string } {
  const shown = url === undefined ? undefined : writtenAddress(url)
  return shown === undefined ? {} : { shown }
}

/** The two parts the bar tones, when what a tab shows is a written name. Text with a scheme is an address, never one. */
export function writtenParts (shown: string): WrittenName | undefined {
  if (/^[a-z][a-z0-9+.-]*:/i.test(shown)) return undefined
  const [found] = NAME_FORMS.read(shown)
  return found === undefined ? undefined : { before: found.before, name: found.name }
}
