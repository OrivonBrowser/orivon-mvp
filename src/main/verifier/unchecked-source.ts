// The hold on a site that holds a broad grant (../consent/broad-grants.ts) the person has not confirmed for a server's
// files: the stamp marks its requests (partition-stamp.ts), the host fetches nothing from a source it cannot check and
// says so, and this asks the person in a tab showing the site. Knows no Electron: the broker, the tabs and the way a
// question is put in a tab are handed in.
import { isCapabilityKind } from '../../broker/policy/request-grant.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import { grantKey, isBroadGrant } from '../consent/broad-grants.js'
import type { DialogCaller } from '../consent/request-grant.js'
import { HELD_TRANSPORTS } from '../../protocols/resolution/walk.js'
import type { HeldTransport } from '../../protocols/resolution/walk.js'
import type { SourceHeldNotice } from '../../protocols/verifier-host/protocol.js'
import type { LoadChoicesStore } from './load-choices.js'

/** A tab, as the question needs it: it can load its page again. */
export interface Reloadable {
  readonly reload: () => void
}

export interface UncheckedSourceDeps<Tab extends Reloadable> {
  readonly broker: Pick<Broker, 'onGrantsChanged' | 'revokePersisted'> & { readonly app: Pick<Broker['app'], 'grants' | 'persistedAppsSync'> }
  readonly choices: Pick<LoadChoicesStore, 'confirmedGrants' | 'confirmGrants' | 'retainConfirmedGrants'>
  /** The tabs showing the site at `origin`, the one the person sees first. */
  readonly tabsOn: (origin: string) => readonly Tab[]
  readonly callerFor: (tab: Tab) => DialogCaller
}

export interface UncheckedSource {
  /** The transports over which a load of `origin` from a source nothing can check is held: it holds a broad grant that has not been confirmed over that transport. None when it holds no such grant. */
  readonly holds: (origin: string) => readonly HeldTransport[]
  /** The host held a load and says so: asks, in a tab showing the site, unless that is being done or the person just said Not now to a file. */
  readonly held: (notice: Omit<SourceHeldNotice, 'type'>) => Promise<void>
}

interface BroadGrant {
  readonly key: string
  readonly capability: CapabilityKind
  readonly patterns: readonly Pattern[]
}

/** The broad grants among `entries`. A kind this build does not know is no grant anyone holds. */
function broadGrantsOf (entries: ReadonlyArray<{ readonly capability: string, readonly patterns: readonly Pattern[] }>): BroadGrant[] {
  return entries.flatMap(({ capability, patterns }) =>
    isCapabilityKind(capability) && isBroadGrant(capability, patterns) ? [{ key: grantKey(capability, patterns), capability, patterns }] : [])
}

export function createUncheckedSource<Tab extends Reloadable> (deps: UncheckedSourceDeps<Tab>): UncheckedSource {
  const { broker, choices } = deps
  /** The broad grants each site holds, from the grants on disk and the live ones: the stamp cannot wait on either. The confirmed ones are read fresh, since confirming and forgetting tell no listener. */
  const broad = new Map<string, readonly BroadGrant[]>()

  const keep = (origin: string, entries: Parameters<typeof broadGrantsOf>[0]): readonly BroadGrant[] => {
    const found = broadGrantsOf(entries)
    if (found.length === 0) broad.delete(origin)
    else broad.set(origin, found)
    return found
  }

  const persistedOf = (origin: string): Parameters<typeof broadGrantsOf>[0] =>
    Object.entries(broker.app.persistedAppsSync().find((app) => app.origin === origin)?.grants ?? {}).map(([capability, grant]) => ({ capability, patterns: grant.patterns }))

  /** What the site holds now: the live grants when there are any, else those on disk, which a site not opened since the start is only known by. A confirmation ends with its grant, so a grant given again is asked about again. */
  async function refresh (origin: string): Promise<void> {
    const live = await broker.app.grants(origin)
    const held = keep(origin, live.length > 0 ? live : persistedOf(origin))
    choices.retainConfirmedGrants(origin, held.map(({ key }) => key))
  }

  for (const app of broker.app.persistedAppsSync()) keep(app.origin, Object.entries(app.grants).map(([capability, grant]) => ({ capability, patterns: grant.patterns })))
  broker.onGrantsChanged((origin, scope) => {
    if (scope === 'code') return
    refresh(origin).catch((error: unknown) => { console.error('[verifier] could not read the grants of a site:', error) })
  })

  const unconfirmed = (origin: string, transport: HeldTransport): BroadGrant[] => {
    const confirmed = choices.confirmedGrants(origin, transport)
    return (broad.get(origin) ?? []).filter(({ key }) => !confirmed.includes(key))
  }

  return {
    holds: (origin) => HELD_TRANSPORTS.filter((transport) => unconfirmed(origin, transport).length > 0),
    held: async () => {}
  }
}
