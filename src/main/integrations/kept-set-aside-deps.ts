// The stores a set-aside of the records this version cannot read takes back what they held from, read off the subsystem context when each is asked: the broker
// and the install are published after the pages start. Tied to Electron through the wallet; the set-aside itself (`kept-set-aside.ts`) is not.
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { SubsystemContext } from '../registry.js'
import { walletServices } from '../wallet/wallet-subsystem.js'
import type { KeptSetAsideDeps } from './kept-set-aside.js'

export function keptSetAsideDeps (ctx: SubsystemContext): KeptSetAsideDeps {
  return {
    integrations: () => ctx.integrations,
    forgetGrants: (principal) => {
      // A set-aside that cannot take the grants back must not go on: the integration would be free to run on them.
      if (ctx.broker === undefined) throw new Error('the broker is not running')
      ctx.broker.use.forgetPrincipal(principal)
    },
    dropAccountUse: (principal) => { walletServices()?.accountSpecific.forgetPrincipal(principal) },
    forgetChoice: (principal) => { ctx.onTheFly?.forgetChoice(principal) },
    principalsOf: (site) => {
      const accounts = walletServices()?.accountSpecific
      const named = [...accounts?.ofOrigin(site).map((grant) => grant.principal) ?? [], ...accounts?.unreadPrincipalsOf(site) ?? []]
      return [...ctx.onTheFly?.principalsOf(site) ?? [], ...named.filter((principal) => parsePrincipal(principal)?.kind === 'integration')]
    },
    tracedSites: () => [...new Set([...ctx.onTheFly?.sites() ?? [], ...walletServices()?.accountSpecific.all().map((grant) => grant.origin) ?? [], ...walletServices()?.accountSpecific.unreadSites() ?? []])],
    owe: (origin) => ctx.integrationInstall?.oweBeforeSetAside(origin),
    release: async (origin) => await ctx.integrationInstall?.releaseIfLast(origin) ?? 'stays',
    oweRelease: (origin) => ctx.integrationInstall?.oweRelease?.(origin) ?? false
  }
}
