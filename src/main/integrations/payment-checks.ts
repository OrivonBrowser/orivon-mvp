// What an install holds a payment facilitator to: every route it declares is one this build can carry out, it reaches the person's keys and
// payments through nothing it uses, and the only code it uses that the browser has no definition of is one a standard installed in the same
// step defines (the node its page asks for the facilitator's own service). Pure.
import type { Integration } from '../../contracts/index.js'
import { readDeclaredLeg } from '../../payments/declared-legs.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { egressKeys, paymentLeg, paymentNoLegs, unknownReach } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import type { PlannedUse } from './planned-uses.js'

export function paymentRefusals (declaration: Integration, uses: readonly PlannedUse[], view: Pick<StandardRegistryView, 'lookup'>, alongside: readonly Integration[]): readonly Refusal[] {
  if (declaration.type !== 'payment') return []
  if (declaration.legs.length === 0) return [paymentNoLegs()]
  const legs = declaration.legs.flatMap((text): Refusal[] => {
    const read = readDeclaredLeg(text)
    return read.ok ? [] : [paymentLeg(text, read.reason)]
  })
  const reach = uses.flatMap((use): Refusal[] => {
    if (use.reachesKeys) return [egressKeys('payment', use.code)]
    const definedAlongside = alongside.some((other) => other.type === 'standard' && other.code === use.code)
    return use.defined || view.lookup(use.code) !== null || definedAlongside ? [] : [unknownReach('payment', use.code)]
  })
  return [...legs, ...reach]
}
