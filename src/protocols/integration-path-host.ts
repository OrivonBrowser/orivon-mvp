// The refusal every lookup gives that skips a session's proxy setting: a name resolver of Chromium's asked directly, Node's own DNS. A host on the
// integration path is decided by the name chain and dialled by a front, so a lookup of its name here would tell this computer's DNS the name
// and answer with an address the chain never judged. Durable: pure over the table it is handed.

import { NAME_ROUTER } from './name-router.js'
import type { NamePath } from './name-router.js'

export const INTEGRATION_HOST_NOT_LOOKED_UP = 'a name on the integration path is not looked up on this computer'

/** Which path a host takes: the browser's table when left out. */
export type PathOfHost = (host: string) => NamePath

const browsersTable: PathOfHost = (host) => NAME_ROUTER.pathOf(host)

/** Whether `host` is on the integration path. */
export function isIntegrationHost (host: string, pathOf: PathOfHost = browsersTable): boolean {
  return pathOf(host) === 'integration'
}

/** Throws for a host on the integration path, before anything is asked of any resolver. */
export function refuseIntegrationHost (host: string, pathOf: PathOfHost = browsersTable): void {
  if (isIntegrationHost(host, pathOf)) throw new Error(INTEGRATION_HOST_NOT_LOOKED_UP)
}

/** `resolve`, except that it rejects for a host on the integration path without calling it. */
export function withoutIntegrationHosts<Args extends [host: string, ...rest: unknown[]], Answer> (resolve: (...args: Args) => Promise<Answer>, pathOf: PathOfHost = browsersTable): (...args: Args) => Promise<Answer> {
  return async (...args) => {
    refuseIntegrationHost(args[0], pathOf)
    return await resolve(...args)
  }
}
