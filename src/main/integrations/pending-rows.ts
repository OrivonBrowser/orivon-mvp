// The groups of Name resolution for the name resolvers this build lists that the profile has not added (`../verifier/pending-resolvers.ts`): each namespace no registry
// group holds is a group of its own, headed as any namespace group, with one row for each resolver (where it stands, why, and Try again) and the engine row, in the person's order.
// The engine row is off and below the resolvers' rows, so the namespace stays closed; the person placing it above them opens the namespace to the engine path, which the router reads
// from the same record (`name-router-feed.ts`). Pure over the list and the record; the page decides nothing about which namespace is closed, and the commands never skip a check:
// Try again runs the ordinary pre-install of the packet.
import { ENGINE_NAME, OTHER_NAMES_KEY } from '../../integrations/registry-model.js'
import { pendingPacketRowId, pendingRowId } from '../verifier/pending-resolvers.js'
import type { PendingPacket } from '../verifier/pending-resolvers.js'
import type { DomainReply } from './integrations-domain.js'
import type { IntegrationsService } from './integrations-service.js'
import { MAX_ID_LENGTH, MAX_KEY_LENGTH, isPosition, isText } from './request-fields.js'
import { headingFor } from './page-rows.js'
import type { PageGroup, PageList, PageRow } from './page-rows.js'

/** What the page uses of the resolvers not added, and the three changes it makes: the person's placing, a try again. */
export interface ResolverRows {
  readonly packets: () => readonly PendingPacket[]
  /** Records that the engine row of `namespace` stands above the resolvers' rows (`first`) or below them. False when it could not be recorded. */
  readonly place: (namespace: string, first: boolean) => Promise<boolean>
  /** Runs the ordinary pre-install of the packet at `origin` again. `unknown`: no listed packet that is not added is at that origin; `busy`: a try is under way; `done`: the try ended (whether it added the packet is in the list). */
  readonly tryAgain: (origin: string) => Promise<'done' | 'busy' | 'unknown'>
}

export interface PendingCommands {
  /** `list` with a group for each namespace a resolver not added waits to serve. */
  readonly withGroups: (list: PageList) => PageList
  /** Answers `tryResolverAgain` (`origin`); any other request: undefined. */
  readonly handle: (request: { readonly type?: unknown, readonly origin?: unknown }) => Promise<DomainReply | undefined>
  /** Answers `move` for a row of a group made here, by placing the engine row; undefined for any other row. */
  readonly move: (request: { readonly id?: unknown, readonly key?: unknown, readonly toIndex?: unknown }) => Promise<DomainReply | undefined>
}

const INVALID: DomainReply = { ok: false, reason: 'invalid-request' }

/** The short word of a resolver's state, in the status column; the reason is the line under its name. */
const STATE_LABEL: Readonly<Record<PendingPacket['state'], string>> = { installing: 'Being added', refused: 'Refused', 'given-up': 'Given up', private: 'Not added' }

const hostOf = (origin: string): string => {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

/** The rows of a closed namespace's group in order: the resolvers' rows in the order of their origins and the engine row, below them unless the person placed it above. */
function rowsOf (namespace: string, packets: readonly PendingPacket[], isPrivate: boolean): PageRow[] {
  const first = packets.some(({ engineFirst }) => engineFirst === true)
  const resolvers = packets.map((packet): PageRow => ({
    id: pendingPacketRowId(packet.origin),
    key: namespace,
    type: 'name-resolution',
    name: `Name resolver from ${hostOf(packet.origin)}`,
    builtIn: true,
    state: 'off',
    order: 0,
    isDefault: false,
    health: { status: 'off', reason: STATE_LABEL[packet.state] },
    privateWindows: false,
    pending: { kind: 'resolver', state: packet.state, reason: packet.reason, canTryAgain: !isPrivate && (packet.state === 'refused' || packet.state === 'given-up') }
  }))
  const engine: PageRow = {
    id: pendingRowId(namespace),
    key: namespace,
    type: 'name-resolution',
    name: ENGINE_NAME,
    builtIn: true,
    engine: true,
    state: first ? 'on' : 'off',
    order: 0,
    isDefault: false,
    health: { status: first ? 'working' : 'off' },
    privateWindows: true,
    pending: { kind: 'engine', first, canPlace: !isPrivate }
  }
  return (first ? [engine, ...resolvers] : [...resolvers, engine]).map((row, order) => ({ ...row, order }))
}

function groupOf (namespace: string): PageGroup {
  return { type: 'name-resolution', key: namespace, kind: 'ordered', keepsDefault: false, heading: headingFor('name-resolution', namespace, []), empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' }
}

export function pendingCommands (service: Pick<IntegrationsService, 'privateSession'>, source: () => ResolverRows | undefined): PendingCommands {
  const closedPackets = (list: PageList): Map<string, PendingPacket[]> => {
    const held = new Set(list.groups.filter((group) => group.type === 'name-resolution').map((group) => group.key))
    const closed = new Map<string, PendingPacket[]>()
    for (const packet of source()?.packets() ?? []) {
      if (packet.namespace === OTHER_NAMES_KEY || held.has(packet.namespace)) continue
      closed.set(packet.namespace, [...closed.get(packet.namespace) ?? [], packet])
    }
    return closed
  }
  /** The namespace the rows of a group made here stand under, and the packets that close it, for a row the request names; undefined for any other row. */
  const closedBy = (id: unknown, key: unknown): { readonly namespace: string, readonly held: ResolverRows, readonly packets: readonly PendingPacket[] } | undefined => {
    if (!isText(id, MAX_ID_LENGTH) || !isText(key, MAX_KEY_LENGTH)) return undefined
    const held = source()
    const packets = held?.packets().filter((packet) => packet.namespace === key) ?? []
    if (held === undefined || packets.length === 0) return undefined
    return id === pendingRowId(key) || packets.some((packet) => id === pendingPacketRowId(packet.origin)) ? { namespace: key, held, packets } : undefined
  }
  return {
    withGroups: (list) => {
      const closed = closedPackets(list)
      if (closed.size === 0) return list
      const groups = [...list.groups]
      const before = groups.findIndex((group) => group.type === 'name-resolution' && group.key === OTHER_NAMES_KEY)
      const lastNames = groups.reduce((last, group, at) => group.type === 'name-resolution' ? at : last, -1)
      groups.splice(before !== -1 ? before : lastNames !== -1 ? lastNames + 1 : groups.length, 0, ...[...closed.keys()].map(groupOf))
      return { ...list, groups, rows: [...list.rows, ...[...closed].flatMap(([namespace, packets]) => rowsOf(namespace, packets, service.privateSession))] }
    },
    handle: async (request) => {
      if (request.type !== 'tryResolverAgain') return undefined
      if (!isText(request.origin, MAX_KEY_LENGTH)) return INVALID
      // A private window adds nothing, so it tries nothing.
      if (service.privateSession) return { ok: false, reason: 'private-session' }
      const held = source()
      if (held === undefined) return { ok: false, reason: 'unavailable' }
      const origin = request.origin
      if (!held.packets().some((packet) => packet.origin === origin && (packet.state === 'refused' || packet.state === 'given-up'))) return { ok: false, reason: 'unknown-entry' }
      const done = await held.tryAgain(origin)
      return done === 'done' ? { ok: true } : { ok: false, reason: done === 'unknown' ? 'unknown-entry' : 'failed' }
    },
    move: async (request) => {
      const named = closedBy(request.id, request.key)
      if (named === undefined) return undefined
      if (!isPosition(request.toIndex)) return INVALID
      if (service.privateSession) return { ok: false, reason: 'private-session' }
      // The engine row is above the resolvers' rows exactly when it is the first row; any other place leaves a resolver not added above it.
      const order = rowsOf(named.namespace, named.packets, false).map((row) => row.id).filter((id) => id !== request.id)
      order.splice(Math.min(request.toIndex, order.length), 0, request.id as string)
      return await named.held.place(named.namespace, order[0] === pendingRowId(named.namespace)) ? { ok: true } : { ok: false, reason: 'failed' }
    }
  }
}
