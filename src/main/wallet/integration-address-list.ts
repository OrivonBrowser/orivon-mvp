// An installed Address list as the wallet knows a list: what it says about itself, in its declaration (hosted as `data`) or over the integration
// channel (`ADDRESS_LIST_0_1`, called by the wallet alone), is checked before it is believed. The list is one path template with exactly one `{i}` the wallet fills in
// and derives through the person's Account and the coin's Crypto, so it never sees a key or an address. The triage then holds the
// template to the coin's key list and to the Account's, and the wallet holds it against the lists it already offers
// (`templatesCollide`); a spelling of the coin's key (`format`) is one of those the coin's own lists use.
import type { Integration, StandardCode } from '../../contracts/index.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import type { AddressListInfo } from '../../wallet/address-list.js'
import { MAX_TEMPLATE, parseTemplate } from '../../wallet/key-list.js'

/** The code the wallet asks an Address list through. */
export { ADDRESS_LIST_CODE } from '../../integrations/dependency-graph.js'

/** Makes one call of `ADDRESS_LIST_0_1` to this list's integration; resolves its answer, rejects when it could not answer. */
export type AddressListCall = (fn: string, args: readonly unknown[]) => Promise<unknown>

/**
 * What a list hosted as `data` answers: the path its accepted declaration names for the coin, in the shape of an answer to `describe`, so it is
 * held to the same checks as one. No code of the list runs. Undefined for a declaration that is no such list; the call answers nothing for a coin
 * the declaration names no path for.
 */
export function declaredListCall (declaration: Integration | undefined): AddressListCall | undefined {
  if (declaration?.type !== 'address-list' || effectiveHosting(declaration) !== 'data') return undefined
  return async (fn, [code]) => {
    const declared = fn === 'describe' ? declaration.paths?.find((path) => path.code === code) : undefined
    return declared === undefined ? undefined : { kind: 'derivation', pathTemplate: declared.pathTemplate, ...(declared.format === undefined ? {} : { format: declared.format }) }
  }
}

export interface IntegrationAddressListDeps {
  /** The registry row of the list: with the code, the id the triage knows it by. */
  readonly id: string
  readonly code: StandardCode
  /** What the person reads: the row's name. */
  readonly label: string
  /** The spellings of the coin's key the browser's own lists of the code use; the list may name one of them. */
  readonly formats: readonly string[]
  readonly call: AddressListCall
  /** Counts against the integration; the reason is a fixed word of this file, never taken from an answer. */
  readonly strike: (reason: string) => void
}

export interface InstalledAddressList {
  /** What the list says about itself, or undefined when it could not answer or answered something the standard does not allow. */
  readonly describe: () => Promise<AddressListInfo | undefined>
}

export { MAX_TEMPLATE }
const FIELDS: readonly string[] = ['kind', 'pathTemplate', 'format']
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined

export function createIntegrationAddressList (deps: IntegrationAddressListDeps): InstalledAddressList {
  const { id, code, label } = deps
  return {
    async describe () {
      let answer: unknown
      try {
        answer = await deps.call('describe', [code])
      } catch {
        return undefined
      }
      if (answer === undefined) return undefined
      const reply = record(answer)
      if (reply === undefined) {
        deps.strike('described itself as something the standard does not allow')
        return undefined
      }
      const { kind, pathTemplate, format } = reply
      const wrong = !Object.keys(reply).every((key) => FIELDS.includes(key)) ||
        (kind !== 'derivation' && kind !== 'fixed') ||
        (kind === 'fixed' && (pathTemplate !== undefined || format !== undefined)) ||
        (kind === 'derivation' && (typeof pathTemplate !== 'string' || pathTemplate.length > MAX_TEMPLATE || parseTemplate(pathTemplate) === null)) ||
        (format !== undefined && (typeof format !== 'string' || !deps.formats.includes(format)))
      if (wrong) {
        deps.strike('described itself as something the standard does not allow')
        return undefined
      }
      return kind === 'fixed'
        ? { id, code, label, kind }
        : { id, code, label, kind: 'derivation', pathTemplate: pathTemplate as string, ...(format === undefined ? {} : { format: format as string }) }
    }
  }
}
