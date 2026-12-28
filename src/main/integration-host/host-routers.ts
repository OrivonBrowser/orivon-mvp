// The routers of the hosts that are live, kept so that Orivon's quit lets go of every port they hold and waits for it. A host lets go of its own ports when it ends, but that is
// started by the end of its page and nothing waits for it, so a port forwarded for a published site would outlive the quit until its lease ran out. Each router bounds its own
// release (`../network/port-mapper.ts`), so waiting for all of them is bounded too. No Electron.
import type { HostRouter } from '../network/router-ports.js'

export type TrackedRouter = Pick<HostRouter, 'closeAll'>

export interface HostRouters {
  /** Notes a host's router while the host lives; what is returned is the router, and its `closeAll` also takes it off. */
  readonly track: <R extends TrackedRouter>(router: R) => R
  /** Lets go of every port of every router still live, and waits for each; one that fails does not stop the others. Never rejects. */
  readonly closeAll: () => Promise<void>
}

export function createHostRouters (): HostRouters {
  const live = new Set<TrackedRouter>()
  return {
    track: (router) => {
      live.add(router)
      return { ...router, closeAll: async () => { live.delete(router); await router.closeAll() } }
    },
    closeAll: async () => {
      await Promise.allSettled([...live].map(async (router) => { live.delete(router); await router.closeAll() }))
    }
  }
}

/**
 * What a quit waits for before the hosts themselves are stopped: the ports let go of and the programs ended, side by side. A router may take longer to answer than the
 * quit waits in all, and a program that is not ended by then outlives the browser.
 */
export async function releaseAtQuit (routers: Pick<HostRouters, 'closeAll'>, programs: { readonly endAtQuit: () => Promise<void> } | undefined): Promise<void> {
  await Promise.all([routers.closeAll(), programs?.endAtQuit()])
}
