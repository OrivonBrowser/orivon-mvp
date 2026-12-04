// Transcribed from docs/architecture/integrations.md, section "What a manifest may declare".
//
// integration-protocols.ts - An integration that serves the pages of an address scheme
//
// Held in its own file so integrations.ts stays under the source-size limit;
// `Integration` there is the union that lists `ProtocolIntegration`. The
// servers an integration reaches are patterns in its `capabilities.net`, as
// a site's are.

import type { IntegrationBase } from './integrations.js'

/** Serves the pages of the address schemes it lists: `<scheme>://<name>/<path>` opens in a tab at `https://<label>.<scheme>.orivon`, every answer the integration's. */
export interface ProtocolIntegration extends IntegrationBase {
  readonly type: 'protocol'
  /** Each a lower-case letter, then lower-case letters and digits, at most 31 characters in all (it becomes a host label). */
  readonly schemes: readonly string[]
  /** A name under a top-level domain the browser serves (`.eth`) written after the scheme opens that name's own site, never asking this integration. `true` is the only accepted value. */
  readonly followsNames?: true
  /** Shown over a tab while one of its pages loads, as this integration's words under its name. */
  readonly loadingScreen?: { readonly title: string, readonly detail?: string }
}
