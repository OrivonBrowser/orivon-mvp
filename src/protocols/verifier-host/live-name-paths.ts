// The paths of the top-level domains as the host holds them: the sets main's name router computed, and the domains found for a proxy (`HostConfig.namePaths`, then `name-paths` while
// the host runs). The service mirrors them into the host's name router, which every reader of the host asks.

import type { NameSignPlace } from '../../contracts/index.js'
import { areSignPlaces, isNameSign } from '../name-forms.js'
import type { LiveNameForm } from '../name-forms.js'
import { isDnsLabel } from '../resolution/dns-name.js'
import { MAX_NAME_PATH_DOMAINS } from './name-resolver-protocol.js'
import type { NamePaths } from './name-resolver-protocol.js'

export interface LiveNamePaths {
  readonly current: () => NamePaths
  /** Replaces the paths with what main sent. A message that is not what main sends changes nothing. */
  readonly set: (paths: unknown) => void
}

const NO_PATHS: NamePaths = Object.freeze({ integration: Object.freeze([]), engine: Object.freeze([]), other: 'engine', found: Object.freeze([]) })

function domainsOf (list: unknown): readonly string[] | undefined {
  if (!Array.isArray(list) || list.length > MAX_NAME_PATH_DOMAINS) return undefined
  return list.every((item) => typeof item === 'string' && isDnsLabel(item)) ? Object.freeze([...list as string[]]) : undefined
}

/** The most characters a form's row id or the name the person reads for it may hold. */
const MAX_FORM_TEXT = 2048
const PLACES: ReadonlySet<unknown> = new Set<NameSignPlace>(['before', 'between', 'after'])

const isFormText = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= MAX_FORM_TEXT

function formOf (value: unknown): LiveNameForm | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { namespace, sign, places, row, by } = value as Partial<Record<keyof LiveNameForm, unknown>>
  if (typeof namespace !== 'string' || !namespace.startsWith('.') || !isDnsLabel(namespace.slice(1))) return undefined
  if (typeof sign !== 'string' || !isNameSign(sign) || !isFormText(row) || !isFormText(by)) return undefined
  if (!Array.isArray(places) || !places.every((place) => PLACES.has(place)) || !areSignPlaces(places as NameSignPlace[])) return undefined
  return Object.freeze({ namespace, sign, places: Object.freeze([...places as NameSignPlace[]]), row, by })
}

/** The forms of the names, none when the list is left out; undefined when it is no list of forms. */
function formsOf (list: unknown): readonly LiveNameForm[] | undefined {
  if (list === undefined) return []
  if (!Array.isArray(list) || list.length > MAX_NAME_PATH_DOMAINS) return undefined
  const forms = list.map(formOf)
  return forms.every((form): form is LiveNameForm => form !== undefined) ? Object.freeze(forms) : undefined
}

/** `paths` as a frozen copy, or undefined when it is not the shape main sends: a list of domains for each path and for the found ones, each a DNS label, and the forms of names, at most the most there may be. */
function wellFormed (paths: unknown): NamePaths | undefined {
  if (typeof paths !== 'object' || paths === null) return undefined
  const { integration, engine, other, found, forms } = paths as Partial<Record<keyof NamePaths, unknown>>
  const integrationDomains = domainsOf(integration)
  const engineDomains = domainsOf(engine)
  const foundDomains = domainsOf(found)
  const nameForms = formsOf(forms)
  if (integrationDomains === undefined || engineDomains === undefined || foundDomains === undefined || nameForms === undefined || (other !== 'integration' && other !== 'engine')) return undefined
  return Object.freeze({ integration: integrationDomains, engine: engineDomains, other, found: foundDomains, ...(nameForms.length > 0 && { forms: nameForms }) })
}

export function createLiveNamePaths (initial: unknown, log: (message: string) => void = () => {}): LiveNamePaths {
  let held = (initial === undefined ? undefined : wellFormed(initial)) ?? NO_PATHS
  if (initial !== undefined && held === NO_PATHS) log('[verifier] the paths of the top-level domains in the config were not what main sends; every name takes the engine path until it is told')
  return {
    current: () => held,
    set (paths) {
      const next = wellFormed(paths)
      if (next === undefined) log('[verifier] main sent paths of the top-level domains that are not what it sends; the ones held stay')
      else held = next
    }
  }
}
