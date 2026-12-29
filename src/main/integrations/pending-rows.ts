// The groups of Name resolution for the name resolvers this build lists that the profile has not added (`../verifier/pending-resolvers.ts`): each namespace no registry
// group holds is a group of its own, headed as any namespace group, with one row for each resolver (where it stands, why, and Try again) and the engine row, in the person's order.
// The engine row is off and below the resolvers' rows, so the namespace stays closed; the person placing it above them opens the namespace to the engine path, which the router reads
// from the same record (`name-router-feed.ts`). A namespace a registry group holds (another resolver was added for it) stays closed the same way: the group keeps its rows, gains the rows of
// the resolvers not added after them, with Try again, and its engine row reads off, since the router closes it; it is placed from a group of its own only, once that other resolver is gone.
// Pure over the list and the record; the page decides nothing about which namespace is closed, and the commands never skip a check: Try again runs the ordinary pre-install of the packet.
import { ENGINE_NAME, OTHER_NAMES_KEY } from '../../integrations/registry-model.js'
import { pendingPacketRowId, pendingRowId } from '../verifier/pending-resolvers.js'
import type { PendingPacket } from '../verifier/pending-resolvers.js'
import type { DomainReply } from './integrations-domain.js'
import type { IntegrationsService } from './integrations-service.js'
import { MAX_ID_LENGTH, MAX_KEY_LENGTH, isPosition, isText } from './request-fields.js'
import type { Request } from './request-fields.js'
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
  readonly handle: (request: Request) => Promise<DomainReply | undefined>
  /** Answers `move` for a row of a group made here, by placing the engine row; undefined for any other row. `heldBy`: the namespaces a registry group holds, whose resolvers not added are not placed. */
  readonly move: (request: Request, heldBy?: ReadonlySet<string>) => Promise<DomainReply | undefined>
}

const INVALID: DomainReply = { ok: false, reason: 'invalid-request' }

/** The short word of a resolver's state, in the status column; the reason is the line under its name. */
const STATE_LABEL: Readonly<Record<PendingPacket['state'], string>> = { installing: 'Being added', refused: 'Refused', 'given-up': 'Given up', private: 'Not added', unreadable: 'Not counted' }

const hostOf = (origin: string): string => {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

/** The row of a resolver not added, in the group of `namespace`. */
const resolverRowOf = (namespace: string, packet: PendingPacket, isPrivate: boolean, order: number): PageRow => ({
  id: pendingPacketRowId(packet.origin),
  key: namespace,
  type: 'name-resolution',
  name: `Name resolver from ${hostOf(packet.origin)}`,
  builtIn: true,
  state: 'off',
  order,
  isDefault: false,
  health: { status: 'off', reason: STATE_LABEL[packet.state] },
  privateWindows: false,
  pending: { kind: 'resolver', state: packet.state, reason: packet.reason, canTryAgain: !isPrivate && (packet.state === 'refused' || packet.state === 'given-up') }
})

/** The rows of a closed namespace's group in order: the resolvers' rows in the order of their origins and the engine row, below them unless the person placed it above. */
function rowsOf (namespace: string, packets: readonly PendingPacket[], isPrivate: boolean): PageRow[] {
  const first = packets.some(({ engineFirst }) => engineFirst === true)
  const resolvers = packets.map((packet) => resolverRowOf(namespace, packet, isPrivate, 0))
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

/** The packets of `namespaces`' groups, by namespace: those a registry group holds (`held`) when `heldOnes`, else those it does not. `*` is never listed. */
function packetsBy (packets: readonly PendingPacket[], held: ReadonlySet<string>, heldOnes: boolean): Map<string, PendingPacket[]> {
  const by = new Map<string, PendingPacket[]>()
  for (const packet of packets) {
    if (packet.namespace === OTHER_NAMES_KEY || held.has(packet.namespace) !== heldOnes) continue
    by.set(packet.namespace, [...by.get(packet.namespace) ?? [], packet])
  }
  return by
}

/** The engine row of a group the registry holds, as the router reads it: off, closed for a resolver not added, unless the person placed it above that resolver. */
const shutEngineRow = (row: PageRow): PageRow => ({ ...row, state: 'off', health: { status: 'off' }, pending: { kind: 'engine', first: false, canPlace: false, held: true } })

export function pendingCommands (service: Pick<IntegrationsService, 'privateSession'>, source: () => ResolverRows | undefined): PendingCommands {
  const heldKeys = (list: PageList): Set<string> => new Set(list.groups.filter((group) => group.type === 'name-resolution').map((group) => group.key.toLowerCase()))
  const closedPackets = (list: PageList): Map<string, PendingPacket[]> => packetsBy(source()?.packets() ?? [], heldKeys(list), false)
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
      const held = packetsBy(source()?.packets() ?? [], heldKeys(list), true)
      if (closed.size === 0 && held.size === 0) return list
      const groups = [...list.groups]
      const before = groups.findIndex((group) => group.type === 'name-resolution' && group.key === OTHER_NAMES_KEY)
      const lastNames = groups.reduce((last, group, at) => group.type === 'name-resolution' ? at : last, -1)
      groups.splice(before !== -1 ? before : lastNames !== -1 ? lastNames + 1 : groups.length, 0, ...[...closed.keys()].map(groupOf))
      // A group the registry holds keeps its rows, as the person ordered them: its engine row reads closed (unless placed first), and the resolvers not added follow its last row.
      const open = (row: PageRow): boolean => held.get(row.key.toLowerCase())?.some(({ engineFirst }) => engineFirst === true) === true
      const kept = list.rows.map((row) => row.type === 'name-resolution' && row.engine === true && held.has(row.key.toLowerCase()) && !open(row) ? shutEngineRow(row) : row)
      const after = (namespace: string): number => Math.max(-1, ...list.rows.filter((row) => row.type === 'name-resolution' && row.key.toLowerCase() === namespace).map((row) => row.order)) + 1
      const joined = [...held].flatMap(([namespace, packets]) => packets.map((packet, at) => resolverRowOf(list.groups.find((group) => group.type === 'name-resolution' && group.key.toLowerCase() === namespace)?.key ?? namespace, packet, service.privateSession, after(namespace) + at)))
      return { ...list, groups, rows: [...kept, ...joined, ...[...closed].flatMap(([namespace, packets]) => rowsOf(namespace, packets, service.privateSession))] }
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
    move: async (request, heldBy = new Set<string>()) => {
      const named = closedBy(request.id, request.key)
      if (named === undefined) return undefined
      if (!isPosition(request.toIndex)) return INVALID
      if (service.privateSession) return { ok: false, reason: 'private-session' }
      // A resolver not added in a group the registry holds has no place of its own to choose: the registry's rows are ordered by the registry.
      if (heldBy.has(named.namespace.toLowerCase())) return { ok: false, reason: 'unknown-entry' }
      // The engine row is above the resolvers' rows exactly when it is the first row; any other place leaves a resolver not added above it.
      const order = rowsOf(named.namespace, named.packets, false).map((row) => row.id).filter((id) => id !== request.id)
      order.splice(Math.min(request.toIndex, order.length), 0, request.id as string)
      return await named.held.place(named.namespace, order[0] === pendingRowId(named.namespace)) ? { ok: true } : { ok: false, reason: 'failed' }
    }
  }
}
