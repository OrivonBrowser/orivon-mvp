// A domain of the internal pages that answers only once what it reads or changes has been restored. The installed apps are restored by the start's
// tail: before it ends an app is not yet served, so a call would take it for a website (a tunnel chosen for it would be a website's, and clearing
// site data would not spare it). The installed integrations are put back beside the first window: before that a page would list what is not yet
// registered. The pages themselves never wait: only these calls do, and only in the first moments of a start. None waits for what web pages wait
// for besides (the packages a new profile is given), so Settings draws while those are being added.
import { startTailEnded } from '../startup/web-ready.js'
import type { InternalDomain } from './internal-ipc.js'

/** `until` is read at each call; left out, it is the end of the start's tail. */
export function afterStartTail (domain: InternalDomain, until: () => Promise<unknown> = startTailEnded): InternalDomain {
  return {
    ...domain,
    handle: async (command, caller) => {
      await until()
      return await domain.handle(command, caller)
    }
  }
}
