// The `writtenAs` member of a name resolver (contracts/name-forms.ts carries the meaning of each): read into exactly the members the contract names, and refused
// where the rules there do not hold, since the address bar offers what a form describes and the browser shows a host as the written name it stands for.
import { isEngineFirstNamespace } from '../../integrations/reserved.js'
import { areSignPlaces, isNameSign } from '../../protocols/name-forms.js'
import type { NameForm, NameSignPlace } from '../../contracts/index.js'
import { present, skip } from './integration-values.js'
import type { Fields } from './integration-values.js'
import { describeValue, reject } from './manifest.js'
import { listOf, strict, text } from './name-call-contracts.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads this list against `contracts/name-forms.ts`. */
export const NAME_FORM_KEYS = ['namespace', 'sign', 'places']

const PLACES: Readonly<Record<NameSignPlace, null>> = { before: null, between: null, after: null }
/** As many forms as a resolver may list namespaces. */
const MAX_FORMS = 32
const ENDING = /^\.[a-z0-9-]{1,63}$/

function readPlaces (declared: Fields, at: string): readonly NameSignPlace[] {
  const list = listOf(declared, at, 'places', Object.keys(PLACES).length, true) ?? []
  const places = list.map((place, index) => {
    if (typeof place !== 'string') return reject(`${at}.places[${String(index)}] must be a string, got ${describeValue(place)}`)
    // A place this Orivon does not know is one a later Orivon added, so the entry is skipped, not refused.
    if (!Object.hasOwn(PLACES, place)) skip(`${at}.places[${String(index)}] is not one this Orivon reads: ${describeValue(place)}`)
    return place as NameSignPlace
  })
  if (!areSignPlaces(places)) reject(`${at}.places must list one place or two, each once, and never both "before" and "after", whose names would stand for the same host`)
  return places
}

/** The list at `path`.writtenAs of the name resolver whose own namespaces are `namespaces`, or undefined when it declares none. */
export function readNameForms (raw: Fields, path: string, namespaces: readonly string[]): readonly Fields[] | undefined {
  const list = listOf(raw, path, 'writtenAs', MAX_FORMS, false)
  if (list === undefined) return undefined
  if (list.length === 0) reject(`${path}.writtenAs must not be empty when present -- omit the field instead`)
  const taken = new Set<string>()
  return list.map((entry, index) => {
    const at = `${path}.writtenAs[${String(index)}]`
    const declared = strict(entry, at, NAME_FORM_KEYS)
    const namespace = text(declared, at, 'namespace', ENDING, 'a dot and a lower-case label such as ".example", never "*"')
    if (!namespaces.includes(namespace)) reject(`${at}.namespace must be one of the resolver's own namespaces, got ${describeValue(namespace)}`)
    if (isEngineFirstNamespace(namespace)) reject(`${at}.namespace must not be a top-level domain the internet's DNS answers, got ${describeValue(namespace)}: its names are hosts already`)
    if (taken.has(namespace)) reject(`${path}.writtenAs lists ${namespace} twice: one form for each namespace`)
    taken.add(namespace)
    const sign = present(declared, 'sign')
    if (typeof sign !== 'string' || !isNameSign(sign)) reject(`${at}.sign must be 1 to 4 characters, each one of ! $ & * + < = > @ ^ ~, a currency sign or an emoji: any other may be taken for a part of an address or of a word, got ${describeValue(sign)}`)
    return { namespace, sign, places: readPlaces(declared, at) }
  })
}

/** What a form's names look like, one for each place its sign may stand (`name@place`, `@place`, `~name` where no name has two parts), each said once: the words the person is asked with. */
export function writtenExamples (forms: readonly NameForm[]): readonly string[] {
  return [...new Set(forms.flatMap(({ sign, places }) => {
    const alone = places.includes('between') ? 'place' : 'name'
    return places.map((place) => place === 'between' ? `name${sign}place` : place === 'before' ? `${sign}${alone}` : `${alone}${sign}`)
  }))]
}
