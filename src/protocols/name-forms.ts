// Names people write with a sign instead of dots (`alice@place`), and the hosts they stand for (`alice--place.example`): the one mapping between the two, in both directions, and
// the table of the ways the resolvers in force write their names. Pure: the registry feeds the table and every reader asks it. No sign is named here. The rules of a form are
// `NameForm`'s (`../contracts/name-forms.ts`).

import type { NameForm, NameSignPlace } from '../contracts/index.js'
import { isALabel } from '../standards/a-label.js'
import { MAX_DNS_NAME } from '../standards/dns-name.js'

/** A form in force, and the integration that brought it. */
export interface LiveNameForm extends NameForm {
  /** The id of the resolver's row in the registry. */
  readonly row: string
  /** What the person reads for the integration. */
  readonly by: string
}

/** A written name in the two parts a person reads it in: `before` is the labels in front of the one at the sign (`sub.`), `name` the site's own (`alice@place`). */
export interface WrittenName {
  readonly before: string
  readonly name: string
}

/** Text read as a name of one form. */
export interface NameReading extends WrittenName {
  readonly form: LiveNameForm
  readonly host: string
  /** The path, query and fragment after the name, with its leading character; empty when there is none. */
  readonly rest: string
}

/** What joins the two labels at a sign in the host. No label holds it but as the start of `xn--`, which `joinedLabel` and `splitLabel` tell apart. */
const JOINT = '--'
const IDN = 'xn--'
/** Put in front of a joined label whose first name is internationalised: a host label that starts `xn--` is read as Punycode, and refused. */
const LEAD = 'x'
const MAX_LABEL = 63
/** The most readings of one text a search of stored addresses is given (`storedParts`). */
export const MAX_STORED_PARTS = 2

const PLAIN_LABEL = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/**
 * A sign's characters: a list and not a rule of what is left out, since Unicode holds many characters drawn like the dot, the slash, the colon and the hyphen an address is read by. The emoji
 * drawn as a small square and as a heavy minus are left out for that.
 */
const SIGN = /^(?:[!$&*+<=>@^~]|\p{Sc}|(?![\u25fd\u25fe\u2796])\p{Emoji_Presentation}){1,4}$/u
/** What a label may hold as typed: a URL parser takes other text for the parts of an address. */
const LABEL_TEXT = /^[\p{L}\p{N}\p{M}-]+$/u
/** The mark that asks for the coloured drawing of the character before it, which a keyboard adds to some emoji. */
const DRAWN_AS_EMOJI = /\ufe0f/g

/** Whether `sign` may mark a name: 1 to 4 characters by the rule of `NameForm.sign`, and the same text after the folding typed text gets. */
export const isNameSign = (sign: string): boolean => SIGN.test(sign) && sign.normalize('NFKC') === sign

/** Whether `places` is one place or two, each once, and never both that stand for one host. */
export function areSignPlaces (places: readonly NameSignPlace[]): boolean {
  return places.length > 0 && new Set(places).size === places.length && !(places.includes('before') && places.includes('after'))
}

/** Whether `label` is a label of a written name as the host spells it: lower-case, two hyphens in a row only in `xn--`. `xn` alone would read as the start of one. */
function isNameLabel (label: string): boolean {
  if (label.length > MAX_LABEL || label === 'xn') return false
  if (PLAIN_LABEL.test(label)) return true
  return label.startsWith(IDN) && PLAIN_LABEL.test(label.slice(IDN.length)) && isALabel(label)
}

/** `text` as a label of a host, internationalised text in Punycode; undefined when it is none. */
function labelOf (text: string): string | undefined {
  if (text.length > MAX_LABEL || !LABEL_TEXT.test(text)) return undefined
  let label = text.toLowerCase()
  if (/[^\x21-\x7e]/.test(label)) {
    try {
      label = new URL(`http://${label}.invalid`).hostname.slice(0, -'.invalid'.length)
    } catch {
      return undefined
    }
  }
  return isNameLabel(label) ? label : undefined
}

/** The one host label the labels at a sign share. */
function joinedLabel (left: string, right: string): string | undefined {
  const label = `${left.startsWith(IDN) ? `${LEAD}${JOINT}` : ''}${left}${JOINT}${right}`
  return label.length <= MAX_LABEL ? label : undefined
}

/** `joinedLabel`, reversed. The parts between joints say by their number which of the two names is internationalised. */
function splitLabel (label: string): readonly [string, string] | undefined {
  const parts = label.split(JOINT)
  const [a = '', b = '', c = '', d = '', e = ''] = parts
  const pair: readonly [string, string] | undefined =
    parts.length === 2 ? [a, b]
      : parts.length === 3 && b === 'xn' ? [a, IDN + c]
        : parts.length === 4 && a === LEAD && b === 'xn' ? [IDN + c, d]
          : parts.length === 5 && a === LEAD && b === 'xn' && d === 'xn' ? [IDN + c, IDN + e]
            : undefined
  return pair !== undefined && isNameLabel(pair[0]) && isNameLabel(pair[1]) && joinedLabel(pair[0], pair[1]) === label ? pair : undefined
}

/** The name in `text`, which holds no path, and the host it stands for in `form`; undefined when it is no name of the form or no host can stand for it. */
function readIn (form: NameForm, text: string): (WrittenName & { readonly host: string }) | undefined {
  const { sign, places, namespace } = form
  const at = text.indexOf(sign)
  if (at === -1) return undefined
  const [left, right] = [text.slice(0, at), text.slice(at + sign.length)]
  const made = (before: string, name: string, own: string): (WrittenName & { readonly host: string }) | undefined => {
    const host = `${before}${own}${namespace}`
    return host.length <= MAX_DNS_NAME ? { before, name, host } : undefined
  }
  if (left === '' || right === '') {
    if (!places.includes(left === '' ? 'before' : 'after')) return undefined
    const label = labelOf(left + right)
    return label === undefined ? undefined : made('', left === '' ? sign + label : label + sign, label)
  }
  if (!places.includes('between')) return undefined
  const labels = left.split('.').map(labelOf)
  const [first, last] = [labels.pop(), labelOf(right)]
  if (first === undefined || last === undefined || labels.includes(undefined)) return undefined
  const joined = joinedLabel(first, last)
  return joined === undefined ? undefined : made(labels.map((label) => `${String(label)}.`).join(''), first + sign + last, joined)
}

/** The name `host` stands for in `form`, or undefined for a host that is no name's: one under another namespace, or one `readIn` would never give. */
function writtenIn (form: NameForm, host: string): WrittenName | undefined {
  const lower = host.toLowerCase()
  if (!lower.endsWith(form.namespace)) return undefined
  const labels = lower.slice(0, -form.namespace.length).split('.')
  const own = labels.pop() ?? ''
  const pair = splitLabel(own)
  let written: WrittenName | undefined
  if (pair !== undefined) written = { before: labels.map((label) => `${label}.`).join(''), name: pair[0] + form.sign + pair[1] }
  else if (labels.length === 0) written = { before: '', name: form.places.includes('after') ? own + form.sign : form.sign + own }
  return written !== undefined && readIn(form, written.before + written.name)?.host === lower ? written : undefined
}

/** `text` as the forms read it: the name, with the full-width spelling of a sign or a letter folded, and what follows it from the first `/`, `?` or `#`, as it was typed. Undefined for a phrase, which holds a space, and for text too long to be a name. */
function nameAndRest (text: string): { readonly name: string, readonly rest: string } | undefined {
  const trimmed = text.trim()
  const end = trimmed.search(/[/?#]/)
  const name = end === -1 ? trimmed : trimmed.slice(0, end)
  if (name === '' || name.length > MAX_DNS_NAME || /\s/.test(trimmed)) return undefined
  return { name: name.normalize('NFKC').replace(DRAWN_AS_EMOJI, ''), rest: trimmed.slice(name.length) }
}

/** Whether a host can stand under `namespace`: a number for a top-level domain makes a URL parser read an address. */
const isHostNamespace = (namespace: string): boolean => /^\.[a-z0-9-]+$/.test(namespace) && URL.canParse(`http://a${namespace}`) && new URL(`http://a${namespace}`).hostname === `a${namespace}`

export class NameForms {
  #forms: readonly LiveNameForm[] = []
  /** The forms whose names are shown as written: the first of each sign, so one text never stands for two sites. */
  #shown: readonly LiveNameForm[] = []

  /** Replaces the forms in force, in the registry's order. A form that breaks a rule of `NameForm` that this table rests on is left out, as is a second one of a namespace. */
  set (forms: readonly LiveNameForm[]): void {
    const taken = new Set<string>()
    this.#forms = Object.freeze(forms.filter(({ namespace, sign, places }) => {
      if (taken.has(namespace) || !isHostNamespace(namespace) || !isNameSign(sign) || !areSignPlaces(places)) return false
      taken.add(namespace)
      return true
    }))
    this.#shown = Object.freeze(this.#forms.filter((form, index) => this.#forms.findIndex(({ sign }) => sign === form.sign) === index))
  }

  all (): readonly LiveNameForm[] {
    return this.#forms
  }

  /** `text` as a name of each form it fits, in the registry's order. A name ends at the first `/`, `?` or `#`. */
  read (text: string): readonly NameReading[] {
    const typed = this.#forms.length === 0 ? undefined : nameAndRest(text)
    if (typed === undefined) return []
    return this.#forms.flatMap((form) => {
      const found = readIn(form, typed.name)
      return found === undefined ? [] : [{ ...found, form, rest: typed.rest }]
    })
  }

  /** The name `host` is shown as, or undefined when it is shown as the host: no form's, or one of a form whose sign an earlier form has. */
  writtenOf (host: string): WrittenName | undefined {
    for (const form of this.#shown) {
      const written = writtenIn(form, host)
      if (written !== undefined) return written
    }
    return undefined
  }

  /** `text` with each host it names shown as the name it stands for: the words of a page or a step, which name a host wherever they were written. An address in it is left as it is. */
  inWords (text: string): string {
    if (this.#shown.length === 0) return text
    return text.replace(/(?<![\w./@:-])[a-z0-9-]+(?:\.[a-z0-9-]+)+(?![\w/@-]|\.\w)/gi, (host) => {
      const written = this.writtenOf(host)
      return written === undefined ? host : written.before + written.name
    })
  }

  /** Whether `host` stands for a name of a form in force, shown as written or not. Such a host opens over plain http. */
  holds (host: string): boolean {
    return this.#forms.some((form) => writtenIn(form, host) !== undefined)
  }

  /** What the server of `host` is asked for in `Host`: the written name when it is ASCII, which is what a header can hold. Undefined for any other host. */
  askedAs (host: string): string | undefined {
    for (const form of this.#forms) {
      const written = writtenIn(form, host)
      if (written === undefined) continue
      const name = written.before + written.name
      return /^[\x21-\x7e]+$/.test(name) ? name : undefined
    }
    return undefined
  }

  /** Whether `address` may hold a host `writtenOf` answers for: a test of its text alone, for a reader of many stored addresses. */
  mayShow (address: string): boolean {
    return this.#shown.some(({ namespace }) => address.includes(namespace))
  }

  /**
   * What a stored address holds when it is shown with `text` in it, for a search of the history or the bookmarks: `alice--pl` for `alice@pl`, and for `@pl` the start of a host (`//pl`)
   * or the end of a joined label (`--pl`), by where the sign may stand. Never a bare word, which other addresses hold too. None when the text has no sign in force.
   */
  storedParts (text: string): readonly string[] {
    const typed = this.#shown.length === 0 ? undefined : nameAndRest(text)
    if (typed === undefined) return []
    const name = typed.name.toLowerCase()
    return this.#shown.flatMap(({ sign, places }) => {
      const at = name.indexOf(sign)
      if (at === -1) return []
      const [left, right] = [name.slice(0, at), name.slice(at + sign.length)]
      const [between, alone] = [places.includes('between'), places.includes(left === '' ? 'before' : 'after')]
      if (left !== '' && right !== '') return between ? [left + JOINT + right] : []
      if (left === '' && right === '') return []
      return [...(alone ? [`//${left}${right}`] : []), ...(between ? [left + JOINT + right] : [])]
    }).map((part) => part + typed.rest).slice(0, MAX_STORED_PARTS)
  }
}

/** The browser's one table, as `NAME_ROUTER` is the one router: main feeds it from the registry and the verifier host from what main sends. */
export const NAME_FORMS = new NameForms()
