// Which Account's panel a confirmation, or the person setting the Account up, may draw, read fresh from the registry and the record of
// what the person accepted. Only an Account gets a body, and only while its origin holds nothing an Account's origin may not: keys on
// this computer or on a device with a network, a code used (but, at an origin the build carries, a sibling's use of an official code that only reads), or a second reach beside them;
// keys held elsewhere with a reach beyond the one transport the Account names. Anything else draws the shell's own body. No Electron, so the rules run under plain vitest.
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { isOfficialCode, parseStandardCode } from '../../broker/policy/standard-code.js'
import type { AccountIntegration, Integration } from '../../contracts/index.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { holdsCamera } from '../integrations/camera-grant.js'
import type { LedgerReading } from '../integrations/ledger-reading.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { REACH_CLASS_BY_TYPE } from '../integrations/reach-tables.js'
import { OFFICIAL_MODULES } from '../../standards/official/index.js'
import { hostPartition } from './host-partition.js'

export interface AccountPanel {
  readonly principal: Principal
  readonly origin: string
  readonly declarationId: string
  /** What the person reads: the declaration's name. */
  readonly name: string
  /** The panel's page at the Account's own origin, which its host's session answers from the pinned bundle. */
  readonly url: string
  /** The session of the Account's host, which the panel opens in. */
  readonly partition: string
}

type Registry = Pick<IntegrationsService, 'entries' | 'grants'>

/** Whether the build's own list pairs `origin` with a package it carries (`isListedOrigin`): the caller reads it from the install subsystem, and it is false while the list is not known. */
export type CarriedOrigin = (origin: string) => boolean

/** Every declaration an origin offers that is installed, one per integration however many rows it has. */
function declarationsOf (entries: readonly IntegrationEntry[], origin: string): readonly Integration[] {
  const seen = new Map<string, Integration>()
  for (const entry of entries) {
    if (entry.builtIn || entry.origin !== origin || entry.principal === undefined || entry.declaration === undefined) continue
    seen.set(entry.principal, entry.declaration)
  }
  return [...seen.values()]
}

/** The transports the Account's descriptors name for keys held elsewhere. */
const transportsOf = (account: AccountIntegration): readonly string[] =>
  account.descriptors.flatMap((descriptor) => descriptor.key.held === 'elsewhere' && descriptor.key.transport !== undefined ? [descriptor.key.transport] : [])

/** The official price codes that have nothing but reads: they are asked a currency and nothing of the caller's, so a use of one moves nothing either. Another node's reads take what the caller hands them (a question to a model, an id), and are none. */
const PRICE_CODES: ReadonlySet<string> = new Set(OFFICIAL_MODULES
  .filter((module) => module.nodeKind === 'price' && module.browserOnly !== true && Object.values(module.groups).every((group) => group.section === 'read'))
  .map((module) => module.code))

/**
 * Whether `code` only reads: an official code's read-only profile (`ETH_NET_0_1_READONLY`), or an official price code. A code that can send, whatever for, is none,
 * and a code a third party defines carries no such promise.
 */
const isOfficialRead = (code: string): boolean => isOfficialCode(code) && (parseStandardCode(code)?.profile === 'READONLY' || PRICE_CODES.has(code))

/**
 * Whether the declarations of an origin leave its Account a panel. Keys held here or on a device: none of the origin's declarations may
 * reach the network or use a code, except that at an origin the build itself carries (`carried`: its list pairs the origin with a package, decided
 * by the caller from `isListedOrigin`) a sibling may use an official code that only reads, which the Account's own host never reads the keys through.
 * Anywhere else a use of any code refuses the panel, and an Account's own use of a code refuses it everywhere. Keys held elsewhere: none may use a code but the
 * transport the Account names. A declaration "reaches the network" here by its type's class (`REACH_CLASS_BY_TYPE`), not by what it declares today:
 * an update of a sibling that adds a socket kind must not put a panel beside it.
 */
export function originAllowsPanel (account: AccountIntegration, declarations: readonly Integration[], carried: boolean): boolean {
  const kept = account.descriptors.some((descriptor) => descriptor.key.held !== 'elsewhere')
  if (kept) {
    const mayRead = (each: Integration): boolean => carried && each.id !== account.id
    return declarations.every((each) => REACH_CLASS_BY_TYPE[each.type] !== 'egress' &&
      (each.uses ?? []).every((use) => mayRead(each) && isOfficialRead(use.code)))
  }
  const transports = transportsOf(account)
  if (transports.length === 0 || transports.length !== account.descriptors.length) return false
  const [transport] = transports
  if (new Set(transports).size !== 1 || transport === undefined) return false
  return declarations.every((each) => {
    if (!(each.uses ?? []).every((use) => use.code === transport)) return false
    if (REACH_CLASS_BY_TYPE[each.type] !== 'egress') return true
    return each.type === 'network-node' && each.codes.every((code) => code === transport)
  })
}

/**
 * The panel of the installed, switched-on Account at `origin` whose declared panel page is `path`, or null: no such Account, more than
 * one declaring that page, its bundle not held, its origin refused by `originAllowsPanel`, or its address not one a host can be named for.
 */
export function accountPanelOf (registry: Registry, body: { readonly origin: string, readonly path: string }, carried: CarriedOrigin): AccountPanel | null {
  const entries = registry.entries()
  const rows = entries.filter((entry) => !entry.builtIn && entry.origin === body.origin && entry.principal !== undefined && entry.state !== 'off' &&
    entry.declaration?.type === 'account' && entry.declaration.panel !== undefined && entryCanonicalPath(body.origin, entry.declaration.panel) === body.path)
  const principals = [...new Set(rows.flatMap((row) => row.principal === undefined ? [] : [row.principal]))]
  const [principal] = principals
  const declaration = rows[0]?.declaration
  if (principals.length !== 1 || principal === undefined || declaration?.type !== 'account') return null
  const parsed = parsePrincipal(principal)
  if (parsed?.kind !== 'integration' || parsed.declarationId !== declaration.id || parsed.origin !== body.origin) return null
  if (registry.grants.get(principal)?.bundleHash === undefined) return null
  if (!originAllowsPanel(declaration, declarationsOf(entries, body.origin), carried(body.origin))) return null
  const partition = hostPartition(body.origin, declaration.id)
  return partition === null ? null : { principal, origin: body.origin, declarationId: declaration.id, name: declaration.name, url: `${body.origin}${body.path}`, partition }
}

/**
 * The panel of the installed Account the registry calls `id`, for the person to open outside a signature (its setup): the Account that
 * `accountPanelOf` would find for the page it declares, so it has the same refusals, and null when it declares no panel.
 */
export function setupPanelOf (registry: Registry, id: string, carried: CarriedOrigin): AccountPanel | null {
  for (const entry of registry.entries()) {
    if (entry.builtIn || entry.id !== id || entry.origin === undefined || entry.declaration?.type !== 'account' || entry.declaration.panel === undefined) continue
    const path = entryCanonicalPath(entry.origin, entry.declaration.panel)
    return path === null ? null : accountPanelOf(registry, { origin: entry.origin, path }, carried)
  }
  return null
}

/**
 * Whether the Account `principal` may use the camera in its panel now: the ledger holds its camera grant (`holdsCamera`) and its origin still
 * leaves it a panel (`originAllowsPanel`), both read from the registry at the moment of the question. A panel an origin no longer allows
 * is one the sheet would not open, so it gets no camera either.
 */
export function panelMayUseCamera (registry: Registry, ledger: LedgerReading, principal: Principal, carried: CarriedOrigin): boolean {
  if (!holdsCamera(registry, ledger, principal)) return false
  const entries = registry.entries()
  const row = entries.find((entry) => !entry.builtIn && entry.principal === principal && entry.origin !== undefined)
  const declaration = row?.declaration
  return row?.origin !== undefined && declaration?.type === 'account' && originAllowsPanel(declaration, declarationsOf(entries, row.origin), carried(row.origin))
}
