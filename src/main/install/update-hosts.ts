// How an update, or a stop, of an installed integration reaches its hosts: every one of them, the declaration's own and its instances on tunnels' routes.
import type { IntegrationHost } from '../integration-host/integration-host.js'
import type { ApplyDeps } from '../integrations/update-apply.js'

export function updateHostsOf (host: () => Pick<IntegrationHost, 'sleep' | 'sleepRoutes' | 'end' | 'refuseStarts' | 'allowStarts'> | undefined): ApplyDeps['hosts'] {
  return {
    sleep: async (principal) => {
      await host()?.sleep(principal)
      await host()?.sleepRoutes(principal)
    },
    end: async (principal) => { await host()?.end(principal) },
    hold: (principal) => {
      const held = host()
      held?.refuseStarts(principal)
      return () => { held?.allowStarts(principal) }
    }
  }
}
