// The stores a set-aside of the records this version cannot read takes back what they held from (the broker's code grants and ledger, the profile's files folders,
// the wallet's Account records), read off the subsystem context when each is asked: the broker and the install are published after the pages start. Tied to Electron through the wallet; the set-aside itself (`kept-set-aside.ts`) is not.
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { SubsystemContext } from '../registry.js'
import { walletServices } from '../wallet/wallet-subsystem.js'
import type { KeptSetAsideDeps } from './kept-set-aside.js'
import { forgetPrincipalFiles } from './principal-files.js'

/** The site of an integration's principal, or undefined for any other string. */
function siteOfIntegration (principal: string): string | undefined {
  const parsed = parsePrincipal(principal)
  return parsed?.kind === 'integration' ? parsed.origin : undefined
}

export function keptSetAsideDeps (ctx: SubsystemContext): KeptSetAsideDeps {
  /** The integrations that hold a code grant, whether or not a record or a row names them. Throws when the broker cannot say, and then nothing is set aside. */
  const heldByBroker = (): readonly Principal[] => ctx.broker?.use.integrationPrincipals() ?? []
  return {
    integrations: () => ctx.integrations,
    forgetGrants: (principal) => {
      // A set-aside that cannot take the grants back must not go on: the integration would be free to run on them.
      if (ctx.broker === undefined) throw new Error('the broker is not running')
      ctx.broker.use.forgetPrincipal(principal)
    },
    forgetHeld: async (principal) => {
      if (ctx.broker === undefined) throw new Error('the broker is not running')
      // Each is tried: a ledger that cannot be forgotten must not keep the folder, nor the other way round.
      const failures: unknown[] = []
      try {
        await ctx.broker.forgetOrigin(principal)
      } catch (error) {
        failures.push(error)
      }
      try {
        await forgetPrincipalFiles(ctx.app.getPath('userData'), principal)
      } catch (error) {
        failures.push(error)
      }
      if (failures.length > 0) throw new AggregateError(failures, 'what the principal holds was not all forgotten')
    },
    dropAccountUse: (principal) => { walletServices()?.accountSpecific.forgetPrincipal(principal) },
    forgetChoice: (principal) => { ctx.onTheFly?.forgetChoice(principal) },
    // A principal is the site's to free only when it is one of that site's: an Account record kept for the site may name an integration of another.
    principalsOf: (site) => {
      const accounts = walletServices()?.accountSpecific
      const named = [...accounts?.ofOrigin(site).map((grant) => grant.principal) ?? [], ...accounts?.unreadPrincipalsOf(site) ?? []]
      return [...new Set([...ctx.onTheFly?.principalsOf(site) ?? [], ...named, ...heldByBroker()].filter((principal) => siteOfIntegration(principal) === site))]
    },
    tracedSites: () => [...new Set([...ctx.onTheFly?.sites() ?? [], ...walletServices()?.accountSpecific.all().map((grant) => grant.origin) ?? [], ...walletServices()?.accountSpecific.unreadSites() ?? [], ...heldByBroker().flatMap((principal) => siteOfIntegration(principal) ?? [])])],
    owe: (origin) => ctx.integrationInstall?.oweBeforeSetAside(origin),
    release: async (origin) => await ctx.integrationInstall?.releaseIfLast(origin) ?? 'stays',
    oweRelease: (origin) => ctx.integrationInstall?.oweRelease?.(origin) ?? false
  }
}
