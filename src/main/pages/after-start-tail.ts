// The internal pages' domains that read or change what the start's tail restores (the installed apps) answer once the
// tail has ended, which is when web pages may first load. Before that an app is not yet served, so a call would
// take it for a website: a tunnel chosen for it would be a website's, and clearing site data would not spare it.
// The pages themselves never wait: only these calls do, and only in the first moments of a start.
import { webContentReady } from '../startup/web-ready.js'
import type { InternalDomain } from './internal-ipc.js'

export function afterStartTail (domain: InternalDomain): InternalDomain {
  return {
    ...domain,
    handle: async (command, caller) => {
      await webContentReady()
      return await domain.handle(command, caller)
    }
  }
}
