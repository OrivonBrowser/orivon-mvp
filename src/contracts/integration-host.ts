// Transcribed from docs/architecture/integration-hosting.md, section "The page-hosted API".
//
// integration-host.ts - What a page-hosted integration is handed to answer with
//
// The only global of this file, `window.orivonIntegration`, exists in the
// sealed host document of an integration whose `hosting` is `page` (and in
// the Worker that document starts), and in no other document: an ordinary
// tab, a Web3site's own page and a dashboard never see it. A component
// reaches the same operations through the WIT world in
// resources/wit/orivon-integration.wit.

import type { OrivonNet } from './capability-api.js'
import type { StandardCode, OrivonUse } from './standards.js'

/**
 * What the browser hands a function of a provided code with each call, and
 * nothing more: how deep the chain of calls is, when the answer is no longer
 * wanted and a signal that fires then. It names neither the site, nor the
 * request the call serves, nor the code as the asker wrote it: an
 * integration learns what its own call carries and nothing of what the
 * person browses.
 */
export interface IntegrationCallContext {
  /** Calls between the first asker and this one; the browser refuses a chain past its depth limit. */
  readonly depth: number
  /** Milliseconds since the epoch at which the call is over. A nested call inherits what is left. */
  readonly deadlineAt: number
  /** Fires when the answer is no longer wanted: the deadline passed or the asker left. */
  readonly signal: AbortSignal
}

/**
 * One function of a provided code. `context` comes first, then the
 * positional arguments the standard defines, already checked against its
 * shape. The result is checked against the shape the standard defines
 * before the asker sees it. A function that throws is answered `'unavailable'`
 * to the asker, so the router walks the person's order to the next provider.
 */
export type IntegrationFunction = (
  context: IntegrationCallContext,
  ...args: readonly unknown[]
) => unknown

/**
 * The functions an integration implements for one code, by the names the
 * standard's module defines. Frozen when `provide` takes it.
 */
export type IntegrationImplementation = Readonly<Record<string, IntegrationFunction>>

/** Where a tunnel is asked to reach. */
export interface TunnelTarget {
  readonly host: string
  readonly port: number
}

/** One stream of tunnelled traffic, as the plaintext bytes of the connection. */
export interface TunnelStream {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
}

/** Opens one stream to `target`, through the tunnel the integration runs. */
export type TunnelOpener = (target: TunnelTarget) => Promise<TunnelStream>

/**
 * `window.orivonIntegration`: how a page-hosted integration answers the
 * browser. It holds no caller, no site and no one on whose behalf a call
 * runs; what it can do is what its type and the grants the person made at
 * install allow.
 */
export interface OrivonIntegrationHost {
  /** The version of this surface. */
  readonly version: 0

  /**
   * Answers a code. Once per code the integration declares in its manifest
   * entry: a second call for a code, or a call for a code the entry does not
   * declare, throws `'invalid'`. The functions are checked against the
   * standard's module at the call: a name the module does not define, a
   * function the module defines and the implementation lacks, or a group
   * the core answers itself (`coreAnswered`) throws `'invalid'`, so an
   * integration implements the groups it provides and never the core's.
   * A call the browser makes before `provide` has run for its code is
   * answered `'unavailable'`.
   */
  provide(code: StandardCode, implementation: IntegrationImplementation): void

  /**
   * Asks the browser for standard codes, as `orivon.use` does for a site and
   * with the same rules, on the integration's own grants: the codes its entry
   * declares in `uses`, as the person granted them at install. Never the
   * grants of the site or the request it serves. A call made while a provided
   * function is running carries the request that function serves and what
   * is left of its deadline.
   */
  readonly use: OrivonUse

  /**
   * Opens connections of its own. Present only on an integration whose type
   * reaches the network (a network node, data gathering or a tunnel) and
   * which holds that reach; absent on every other type, so a logic type has
   * no way out but codes. The same operations, checks and errors as
   * `orivon.net`, and the person's route for the integration's origin
   * beneath them.
   */
  readonly net?: Pick<OrivonNet, 'connect' | 'connectSecure' | 'lookup'>

  /**
   * Registers the opener the browser calls to carry its own traffic. Present
   * only on an integration whose entry declares type `tunnel`; absent on
   * every other. Once: a second call throws `'invalid'`. The browser calls
   * `open` for each connection routed through this tunnel and never with
   * more than the target.
   */
  provideTunnel?(open: TunnelOpener): void
}
