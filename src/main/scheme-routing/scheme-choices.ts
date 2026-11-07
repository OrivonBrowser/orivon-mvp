// The app the person chose to open each kind of link in (d-0596): "always open magnet links in this app". The registry of
// integrations keeps the choice, as the active row of the scheme's 'link-scheme' key (`../integrations/link-scheme-rows.ts`);
// this class is the small surface the rest of the shell reads it through. A private session has no registry to write to,
// so it holds its choices in memory. Disposable: no state of its own beyond that map.
import { originFromUrl } from '../../broker/policy/origin.js'
import { blockedWords } from '../integrations/blocked-lists.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { choiceSchemesFor, chooseHandler, choicesSignature, chosenOrigin, forgetHandler, schemesChosenFor } from '../integrations/link-scheme-rows.js'
import { isHandableScheme } from '../sessions/external-links.js'

/** The part of the registry the choices go through. */
export type SchemeRegistry = Pick<IntegrationsService, 'entries' | 'change' | 'onChange' | 'wouldRefuse' | 'blockedFiles'>

/** A choice the registry would not keep because a file of it cannot be used: `refused` says so, with the ways out, for the person. */
export interface ChoiceRefused {
  readonly refused: string
}

/** What a choice reads as in the registry until the app's own words are known: its address, without the scheme. */
export const handlerName = (origin: string): string => new URL(origin).host

/** The words of a refusal that a file of the registry caused, and undefined for any other result. */
function blockedRefusal (registry: SchemeRegistry, reason: string | undefined): ChoiceRefused | undefined {
  return reason === 'list-unreadable' ? { refused: blockedWords(registry.blockedFiles()) } : undefined
}

/**
 * Makes the app at `origin` the one `scheme`'s links go to. False when the scheme or the origin is not one a link may be routed by, or the registry
 * refused; the words of the refusal when a file of the registry cannot be used.
 */
export function rememberHandler (registry: SchemeRegistry, scheme: string, origin: string, now: () => number = Date.now): boolean | ChoiceRefused {
  if (!isHandableScheme(scheme) || originFromUrl(origin) !== origin) return false
  const result = registry.change((entries) => chooseHandler(entries, { scheme, origin, name: handlerName(origin), now: now() }))
  if (result.ok) return true
  console.error(`[scheme-routing] could not keep ${origin} as the app for ${scheme} links: ${result.reason}`)
  return blockedRefusal(registry, result.reason) ?? false
}

export class SchemeChoices {
  readonly #registry: SchemeRegistry | null
  readonly #now: () => number
  /** The choices of a private session, which has no registry to keep them in. */
  readonly #memory = new Map<string, string>()
  readonly #listeners = new Set<() => void>()
  #stopListening: (() => void) | undefined
  #heard = ''

  /** A null registry keeps the choices in memory only, for a private session. */
  constructor (registry: SchemeRegistry | null, now: () => number = Date.now) {
    this.#registry = registry
    this.#now = now
  }

  /** The origin of the app chosen for `scheme`, or undefined when the person is asked each time. */
  get (scheme: string): string | undefined {
    return this.#registry === null ? this.#memory.get(scheme) : chosenOrigin(this.#registry.entries(), scheme)
  }

  /** The words that say why `set(scheme, origin)` would not keep the choice, when a file of the registry cannot be used; undefined when it would. Asked before the person is asked. */
  refusalOf (scheme: string, origin: string): ChoiceRefused | undefined {
    const registry = this.#registry
    if (registry === null || !isHandableScheme(scheme) || originFromUrl(origin) !== origin) return undefined
    return blockedRefusal(registry, registry.wouldRefuse((entries) => chooseHandler(entries, { scheme, origin, name: handlerName(origin), now: this.#now() })))
  }

  /** Keeps the choice; the words of the refusal when a file of the registry cannot be used, so the person is told. */
  set (scheme: string, origin: string): ChoiceRefused | undefined {
    if (this.#registry !== null) {
      if (this.get(scheme) === origin) return undefined
      const done = rememberHandler(this.#registry, scheme, origin, this.#now)
      return typeof done === 'object' ? done : undefined
    }
    if (!isHandableScheme(scheme) || originFromUrl(origin) !== origin || this.#memory.get(scheme) === origin) return undefined
    this.#memory.set(scheme, origin)
    for (const listener of [...this.#listeners]) listener()
    return undefined
  }

  /** Back to asking each time. False when nothing was chosen or the registry refused; the words of the refusal when a file of it cannot be used. */
  forget (scheme: string): boolean | ChoiceRefused {
    if (this.get(scheme) === undefined) return false
    if (this.#registry === null) {
      this.#memory.delete(scheme)
      for (const listener of [...this.#listeners]) listener()
      return true
    }
    const result = this.#registry.change((entries) => forgetHandler(entries, scheme))
    if (result.ok) return true
    console.error(`[scheme-routing] could not take ${scheme} links back to asking each time: ${result.reason}`)
    return blockedRefusal(this.#registry, result.reason) ?? false
  }

  /** Every scheme `origin` was chosen for. */
  schemesOf (origin: string): string[] {
    if (this.#registry !== null) return schemesChosenFor(this.#registry.entries(), origin)
    return [...this.#memory].filter(([, chosen]) => chosen === origin).map(([scheme]) => scheme)
  }

  /** The schemes `origin` was chosen for by a choice the browser remembers, as opposed to those an integration the person installed takes: only these end with the site. */
  choicesOf (origin: string): string[] {
    return this.#registry === null ? this.schemesOf(origin) : choiceSchemesFor(this.#registry.entries(), origin)
  }

  /** Called when a choice changes, not when the registry changes for another reason. Returns the removal. */
  onChange (listener: () => void): () => void {
    this.#listeners.add(listener)
    if (this.#registry !== null && this.#stopListening === undefined) {
      this.#heard = this.#signature()
      this.#stopListening = this.#registry.onChange(() => {
        const now = this.#signature()
        if (now === this.#heard) return
        this.#heard = now
        for (const each of [...this.#listeners]) each()
      })
    }
    return () => {
      this.#listeners.delete(listener)
      if (this.#listeners.size > 0) return
      this.#stopListening?.()
      this.#stopListening = undefined
    }
  }

  #signature (): string {
    return this.#registry === null ? '' : choicesSignature(this.#registry.entries())
  }
}
