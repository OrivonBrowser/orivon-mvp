// What an install holds an Account to: keys kept on this computer or on a device reach no network and use no code; keys kept
// elsewhere reach them through exactly one network code, the one every descriptor names, and nothing else; an Account that lists USB
// devices (`capabilities.devices.hid`) keeps every key on the device, so it reaches no network; an Account that uses the camera (`capabilities.media.camera`) keeps every key here or on a device
// and reaches no network, so what the camera shows it has no way out. The rule is read from the whole declaration, so a descriptor of
// one kind cannot lend its reach to another's keys. Pure.
import type { Integration, StandardCode } from '../../contracts/index.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { accountCameraReach, accountDeviceReach, accountKept, accountMixed, accountReach, accountTransportUnknown } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'

/** The one transport an Account's keys are reached through, when it has keys kept elsewhere and they name a single code. */
export function transportOf (declaration: Integration): StandardCode | undefined {
  if (declaration.type !== 'account') return undefined
  const codes = new Set(declaration.descriptors.flatMap((descriptor) => descriptor.key.held === 'elsewhere' && descriptor.key.transport !== undefined ? [descriptor.key.transport] : []))
  const [only] = codes
  return codes.size === 1 && declaration.descriptors.every((descriptor) => descriptor.key.held === 'elsewhere') ? only : undefined
}

/** Whether `code` is a code the browser defines as a network code, or one a standard installed in the same step defines. */
function isNetworkCode (code: StandardCode, view: Pick<StandardRegistryView, 'lookup'>, alongside: readonly Integration[]): boolean {
  return view.lookup(code)?.kind === 'network-node' || alongside.some((other) => other.type === 'standard' && other.code === code)
}

export function accountRefusals (declaration: Integration, view: Pick<StandardRegistryView, 'lookup'>, alongside: readonly Integration[]): readonly Refusal[] {
  if (declaration.type !== 'account') return []
  const uses = (declaration.uses ?? []).map((use) => use.code)
  const held = new Set(declaration.descriptors.map((descriptor) => descriptor.key.held))
  const kept = held.has('here') || held.has('device')
  // What the camera shows the Account's page must have no way out, whatever the person's keys are held by.
  if (declaration.capabilities?.media?.camera === true && (held.has('elsewhere') || uses.length > 0)) return [accountCameraReach()]
  // The USB grant lends the person's devices to the Account's page, so what it says about where its keys are cannot be what keeps a network from it.
  if ((declaration.capabilities?.devices?.hid?.length ?? 0) > 0) {
    if (!declaration.descriptors.every((descriptor) => descriptor.key.held === 'device')) return [accountDeviceReach()]
    return uses.length === 0 ? [] : [accountKept()]
  }
  if (kept && held.has('elsewhere')) return [accountMixed()]
  if (kept || !held.has('elsewhere')) return uses.length === 0 ? [] : [accountKept()]
  const transports = [...new Set(declaration.descriptors.flatMap((descriptor) => descriptor.key.transport === undefined ? [] : [descriptor.key.transport]))]
  const [transport] = transports
  if (transport === undefined || transports.length !== 1) return [accountReach(transports)]
  if (!isNetworkCode(transport, view, alongside)) return [accountTransportUnknown(transport)]
  return uses.length === 1 && uses[0] === transport ? [] : [accountReach([transport])]
}
