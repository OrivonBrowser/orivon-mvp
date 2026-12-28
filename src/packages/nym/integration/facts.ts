// What the hidden page says of its tunnels, to a bug report, to the person and to the package's own page: counts and closed words. No name of
// an identity and no gateway is in any of it.
import type { ReportFact } from '../../../contracts/index.js'
import type { NymView } from '../gui-channel.js'
import type { NymPrivacy } from '../settings.js'
import type { InstancesSnapshot } from './instances.js'

/** Which kind of problem a snapshot's words are of. */
function problemKind (problem: string | undefined): 'none' | 'start-failed' | 'stalled' | 'cap' {
  if (problem === undefined) return 'none'
  if (problem.startsWith('a Nym tunnel could not come up')) return 'start-failed'
  return problem.includes('carried nothing') ? 'stalled' : 'cap'
}

export function reportFacts (snapshot: InstancesSnapshot, privacy: NymPrivacy, cap: number): Record<string, ReportFact> {
  return { 'tunnels.open': snapshot.ready, 'tunnels.connecting': snapshot.connecting, 'tunnels.started': snapshot.started, 'tunnels.cap': cap, privacy, problem: problemKind(snapshot.problem) }
}

export function viewOfSnapshot (snapshot: InstancesSnapshot, privacy: NymPrivacy): NymView {
  const failed = snapshot.problem !== undefined && snapshot.ready === 0 && snapshot.connecting === 0
  const state = snapshot.ready > 0 ? 'ready' : snapshot.connecting > 0 ? 'connecting' : failed ? 'failed' : 'idle'
  return { privacy, open: snapshot.ready, connecting: snapshot.connecting, state, ...(snapshot.problem === undefined ? {} : { reason: snapshot.problem }) }
}
