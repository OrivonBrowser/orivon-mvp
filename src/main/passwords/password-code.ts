// How the browser asks for a saved login: the one typed door to `PASSWORD_0_1`. Every ask is a call of the browser's own
// password principal, which the router lets reach a browser-only code; a page, an integration and the other internal
// callers have no such door. A call that fails is logged and answers as nothing was found, so a fill never happens
// on a failure.
import { PASSWORDS_CODE } from '../integrations/builtins/passwords.js'
import type { StandardRouter } from '../standards/standard-router.js'
import type { RevealedLogin } from './vault-account.js'

/** The caller of `PASSWORD_0_1`. A provider answers no other. */
export const PASSWORDS_PRINCIPAL = 'internal:passwords'

/** A login listed for a site, with the Account that holds it. `accountId` names that Account for the calls that follow. */
export interface SiteLogin {
  readonly accountId: string
  /** The name of the Account as the person reads it. */
  readonly account: string
  readonly id: string
  readonly username: string
  readonly used: number
}

export interface PasswordCode {
  listForSite: (origin: string) => Promise<readonly SiteLogin[]>
  /** The user name and password of one login, only when it is saved under `origin` in the Account named. */
  reveal: (accountId: string, origin: string, id: string) => Promise<RevealedLogin | null>
  save: (accountId: string, origin: string, username: string, password: string) => Promise<string | null>
  remove: (accountId: string, id: string) => Promise<boolean>
}

type Door = Pick<StandardRouter, 'callInternal'>

/** `door` is read at each call: the standards may start after the services that hold this. */
export function createPasswordCode (door: () => Door | undefined, log: (message: string) => void = console.error): PasswordCode {
  async function ask<T> (fn: string, args: readonly unknown[], onBehalfOf: string | undefined, none: T): Promise<T> {
    try {
      const router = door()
      if (router === undefined) throw new Error('the standards have not started')
      return await router.callInternal(PASSWORDS_PRINCIPAL, PASSWORDS_CODE, fn, args, onBehalfOf === undefined ? {} : { onBehalfOf }) as T
    } catch (error) {
      const code = (error as { code?: unknown }).code
      log(`[passwords] ${PASSWORDS_CODE} ${fn} failed: ${typeof code === 'string' ? code : 'unexpected'}`)
      return none
    }
  }
  return {
    listForSite: async (origin) => await ask<readonly SiteLogin[]>('listForSite', [origin], origin, []),
    reveal: async (accountId, origin, id) => await ask<RevealedLogin | null>('reveal', [accountId, origin, id], origin, null),
    save: async (accountId, origin, username, password) => await ask<string | null>('save', [accountId, origin, username, password], origin, null),
    remove: async (accountId, id) => await ask('remove', [accountId, id], undefined, false)
  }
}
