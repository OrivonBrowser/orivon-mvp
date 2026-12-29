// `PASSWORD_0_1` answered by the browser's own Crypto, "Orivon passwords". It holds no password: it asks the vault
// Accounts it is given, one operation at a time, and puts nothing between a login and the Account that owns it.
// A call that names an Account goes to that Account alone; if that Account cannot answer, the call is denied, never
// handed to another Account or another provider, so a typed password reaches only the vault it was saved for.
import { fail } from '../../broker/errors.js'
import { drawnLine } from '../../standards/decoders/hidden-characters.js'
import type { AccountProvider } from '../../wallet/account.js'
import { PASSWORDS_PROVIDER_ID } from '../integrations/builtins/passwords.js'
import { servedBy } from '../standards/builtin-providers/environment.js'
import type { BuiltinEnvironment } from '../standards/builtin-providers/environment.js'
import type { CodeProvider } from '../standards/standard-router.js'
import { PASSWORDS_PRINCIPAL } from './password-code.js'
import type { SiteLogin } from './password-code.js'
import { isStorableOrigin } from './passwords-file.js'
import { answerOf, entryRequest } from './vault-account.js'
import type { EntryAnswers, EntryOperation } from './vault-account.js'

/** One Account that holds logins, as the Crypto may ask it. */
export interface VaultAccountRef {
  /** The registry row of the provider that holds the Account. */
  readonly entryId: string
  readonly accountId: string
  /** What the person reads for the Account, set by the browser from its registry row. */
  readonly name: string
  /** The scheme of the descriptor that lists `password-entry`. */
  readonly scheme: string
  readonly provider: Pick<AccountProvider, 'accountOperate'>
}

export interface PasswordsProviderOptions {
  readonly env: BuiltinEnvironment
  /** The vault Accounts the browser holds itself, to ask now and in the order their logins are listed. Read at each call. */
  readonly accounts: () => Promise<readonly VaultAccountRef[]>
  /** The vault Accounts a site installed, listed after those: each has to be asked which accounts it holds, so it is never waited for before the others are asked. */
  readonly installed?: (() => Promise<readonly VaultAccountRef[]>) | undefined
}

/** How long one vault Account may take to list: a slow one adds nothing, and the others are still listed. */
export const LIST_WAIT_MS = 4000
const MAX_LISTED = 256
const MAX_NAME = 120
const DENIED = 'this call is not allowed'

/** The handle the other calls name an Account by: the row of its provider and its own id, which two providers may share. */
export const accountHandle = (ref: Pick<VaultAccountRef, 'entryId' | 'accountId'>): string => `${ref.entryId} ${ref.accountId}`

/** A name the Account chose or the registry gave, as one line the person can read: a character that draws as nothing or as a blank is spelled `\u{...}`, and a name with no character at all is the plain one. */
const readable = (name: string): string => drawnLine(name, MAX_NAME) || 'Saved passwords'

export function createPasswordsProvider ({ env, accounts, installed }: PasswordsProviderOptions): CodeProvider {
  /** The answer of one Account, or undefined when it refused, failed or answered with something that is not the answer. The question ends when `signal` does. */
  async function ask<K extends EntryOperation['op']> (ref: VaultAccountRef, operation: Extract<EntryOperation, { op: K }>, signal: AbortSignal): Promise<EntryAnswers[K] | undefined> {
    try {
      const reply = await ref.provider.accountOperate(ref.accountId, entryRequest(ref.scheme, operation), { signal })
      return reply.ok ? answerOf(operation.op, reply.signature) : undefined
    } catch {
      return undefined
    }
  }

  /** The Account a call names, or a denial: an unknown handle is refused like one that cannot answer. */
  async function named (handle: string): Promise<VaultAccountRef> {
    const ref = (await accounts()).find((candidate) => accountHandle(candidate) === handle) ??
      (await installedRefs()).find((candidate) => accountHandle(candidate) === handle)
    if (ref === undefined) throw fail('denied', DENIED)
    return ref
  }

  /** The answer of the Account a call names; its failure is the call's denial, since a provider after this one must not be asked. */
  async function answerFrom<K extends EntryOperation['op']> (handle: string, operation: Extract<EntryOperation, { op: K }>, signal: AbortSignal): Promise<EntryAnswers[K]> {
    const reply = await ask(await named(handle), operation, signal)
    if (reply === undefined) throw fail('denied', DENIED)
    return reply
  }

  async function listed (ref: VaultAccountRef, origin: string, signal: AbortSignal): Promise<SiteLogin[]> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const givenUp = new AbortController()
    const late = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => { givenUp.abort(); resolve(undefined) }, LIST_WAIT_MS)
      timer.unref()
    })
    const reply = await Promise.race([ask(ref, { op: 'list', origin }, AbortSignal.any([signal, givenUp.signal])), late]).finally(() => { clearTimeout(timer) })
    return (reply ?? []).map((login): SiteLogin => ({ accountId: accountHandle(ref), account: readable(ref.name), ...login }))
  }

  /** The installed Accounts' vault references, or none when they do not come in `LIST_WAIT_MS`. */
  async function installedRefs (): Promise<readonly VaultAccountRef[]> {
    if (installed === undefined) return []
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<readonly VaultAccountRef[]>((resolve) => {
      timer = setTimeout(resolve, LIST_WAIT_MS, [])
      timer.unref()
    })
    return await Promise.race([installed().catch((): readonly VaultAccountRef[] => []), late]).finally(() => { clearTimeout(timer) })
  }

  return {
    id: PASSWORDS_PROVIDER_ID,
    name: 'Orivon passwords',
    where: 'this computer',
    codes: ['PASSWORD_0_1'],
    async call (_code, fn, args, context) {
      // The router lets every internal caller reach a browser-only code; this one answers the password code's own.
      if (servedBy(env, context).caller !== PASSWORDS_PRINCIPAL) throw fail('denied', DENIED)
      const text = (at: number): string => args[at] as string
      switch (fn) {
        case 'listForSite': {
          if (!isStorableOrigin(text(0))) throw fail('invalid', 'the origin is not a web address')
          const origin = text(0)
          // The installed ones are looked for while the browser's own are asked, so a slow one holds none of them back.
          const [own, theirs] = await Promise.all([
            accounts().then(async (refs) => await Promise.all(refs.map(async (ref) => await listed(ref, origin, context.signal)))),
            installedRefs().then(async (refs) => await Promise.all(refs.map(async (ref) => await listed(ref, origin, context.signal))))
          ])
          return [...own.flat(), ...theirs.flat()].slice(0, MAX_LISTED)
        }
        case 'reveal': return await answerFrom(text(0), { op: 'reveal', origin: text(1), id: text(2) }, context.signal)
        case 'save': return await answerFrom(text(0), { op: 'save', origin: text(1), username: text(2), password: text(3) }, context.signal)
        case 'remove': return await answerFrom(text(0), { op: 'remove', id: text(1) }, context.signal)
        default: throw fail('invalid', `${fn} is not a function of this code`)
      }
    }
  }
}
