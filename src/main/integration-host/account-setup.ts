// An installed Account's setup: the person opens the Account's own panel from the Integrations page, outside any signature, so an Account
// that needs the person at a device (a hardware wallet) has a place to add its accounts. The panel is drawn in the confirmation sheet with
// no request: a title, the panel and one Close. Which panel, and who may have one, is `setupPanelOf`; this file decides only whether
// this window offers it and asks the sheet for it over the tab that pressed the button. No Electron, so the rules run under plain vitest.
import type { ConfirmSpec } from '../shell/confirm-sheet/confirm-spec.js'
import { cleanPanelName } from '../shell/confirm-sheet/confirm-spec.js'
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { setupPanelOf } from './account-panel.js'
import type { AccountPanel, CarriedOrigin } from './account-panel.js'

/** The code an Account answers; the sheet's spec needs one, and a setup draws it nowhere. */
const ACCOUNT_CODE = 'ACCOUNT_0_1'

export interface AccountSetupDeps {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants' | 'privateSession'>
  /** Whether an origin is one the build itself carries (`originAllowsPanel`). */
  readonly carried: CarriedOrigin
  /** Asks the sheet for `spec` over the tab that holds `contents`; `answer` settles when the sheet has ended, however it did. */
  readonly ask: (contents: unknown, spec: ConfirmSpec) => { readonly answer: Promise<unknown>, readonly finish: () => void }
  /** How many accounts the installed Account the registry calls `id` lists now. */
  readonly accountsOf: (id: string) => Promise<number>
  /** A setup sheet has ended: what the Accounts list says of the Account may have changed. */
  readonly ended: () => void
}

export type AccountSetupReply = { readonly ok: true } | { readonly ok: false, readonly reason: 'unavailable' }

/**
 * The panel of the Account `id` when this window offers its setup: the Account is installed, on, declares a panel its origin may draw,
 * and, in a private window, was allowed there. A private window that did not allow it offers nothing, whatever the page asks.
 */
function offeredPanel (deps: AccountSetupDeps, id: string): AccountPanel | null {
  const panel = setupPanelOf(deps.integrations, id, deps.carried)
  if (panel === null || !deps.integrations.privateSession) return panel
  const row = deps.integrations.entries().find((entry) => entry.id === id && !entry.builtIn)
  return row !== undefined && allowedInPrivateWindows(row) ? panel : null
}

/** What the sheet is asked for: the Account's name as a title, and its panel as the body. Everything else is the shell's. */
export function setupSpecOf (panel: AccountPanel): ConfirmSpec {
  const name = cleanPanelName(panel.name) || 'Account'
  return {
    asker: { kind: 'internal', label: name },
    verb: 'be set up',
    code: ACCOUNT_CODE,
    facts: { headline: `${name} setup`, rows: [], chips: [] },
    operationScore: 'not rated',
    risk: 'low',
    body: { kind: 'integration', origin: panel.origin, path: panel.url.slice(panel.origin.length) },
    setup: true
  }
}

/** How many accounts the Account `id` lists, or null when this window offers it no setup (no button). */
export async function setupAccounts (deps: AccountSetupDeps, id: string): Promise<number | null> {
  return offeredPanel(deps, id) === null ? null : await deps.accountsOf(id)
}

/** The setups shown over each tab by the Account's principal, so a second press while one is open asks for nothing. */
const shownOver = new WeakMap<object, Set<string>>()

/** Opens the setup of the Account `id` over the tab that holds `contents`. One that is already open there is not opened twice. */
export function openAccountSetup (deps: AccountSetupDeps, contents: unknown, id: string): AccountSetupReply {
  const panel = offeredPanel(deps, id)
  if (panel === null || typeof contents !== 'object' || contents === null) return { ok: false, reason: 'unavailable' }
  const shown = shownOver.get(contents) ?? new Set<string>()
  if (shown.has(panel.principal)) return { ok: true }
  shown.add(panel.principal)
  shownOver.set(contents, shown)
  const sheet = deps.ask(contents, setupSpecOf(panel))
  const over = (): void => {
    shown.delete(panel.principal)
    sheet.finish()
    deps.ended()
  }
  void sheet.answer.then(over, over)
  return { ok: true }
}
