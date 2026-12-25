// Whether an update rests on pointers nobody proved: a name's contenthash that leads through a DNSLink, or a node that could not prove its answer. Pure over the plan and the
// recorded publishers.
import type { Publisher } from '../../integrations/publisher.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { UpdatePlan } from './update-plan.js'

export type PublisherOf = (principal: Principal) => Publisher | undefined

/** Whether `update` is of a `.eth` name that no proving node said where it points: its files would come from an answer nobody checked. */
export function nameUnproven (update: UpdatePlan, publisherOf: PublisherOf): boolean {
  return update.offered.root?.pointersVerified === false && update.items.some((item) => publisherOf(item.principal)?.kind === 'owner')
}

/**
 * Whether `update` brings files that a pointer nobody proved (a DNS answer, a reader's word) named, to an integration whose site is not its own content. A move nobody is
 * asked about never takes them: `judgePublisher` cannot tell who answered.
 */
export function unprovenFiles (update: UpdatePlan, publisherOf: PublisherOf): boolean {
  return update.offered.root?.pointersVerified === false && update.items.some((item) => publisherOf(item.principal)?.kind !== 'fixed')
}
