// The Payments list: the facilitators in the person's order, which is their priority, each with its switch and a grip to move it,
// and under them the rules for each payment type. The registry keeps the payment type's rows as an unordered group, because a
// payment uses every facilitator that is on; the person's order only ranks them, so this list draws the group as an ordered one.
import { h, replaceChildren } from '../../shared/dom.js'
import { PRIVATE_PAYMENTS } from '../payment-rules.js'
import type { PageContext, Reply, Snapshot, TypeInfo, TypeView } from '../types.js'
import { forgetDrafts, paymentRulesSection } from './payment-rules.js'
import type { RulesAnswer } from './payment-rules.js'
import { typeListView } from './type-list.js'

type Answer = Reply | RulesAnswer

const isRules = (answer: Answer | undefined): answer is RulesAnswer => answer !== undefined && answer.ok && 'rules' in answer

/** The snapshot with the payment group drawn as an ordered one under the heading 'Facilitators'. */
const withOrderedFacilitators = (snapshot: Snapshot): Snapshot => ({
  ...snapshot,
  groups: snapshot.groups.map((group) => group.type === 'payment' ? { ...group, kind: 'ordered' as const, heading: 'Facilitators' } : group)
})

export function paymentsView (): TypeView {
  /** The rules last asked for and the snapshot they were asked against: the same snapshot needs no new ask. */
  let held: { readonly snapshot: Snapshot, readonly answer: RulesAnswer | undefined } | null = null
  let latest = 0

  function ask (ctx: PageContext): void {
    const turn = ++latest
    const asked = ctx.snapshot
    void ctx.request<Answer | undefined>('paymentRules').then((answer) => {
      if (turn !== latest) return
      held = { snapshot: asked, answer: isRules(answer) ? answer : undefined }
      ctx.repaint()
    })
  }

  return {
    render: (root: HTMLElement, info: TypeInfo, ctx: PageContext, place) => {
      // A private window runs no payment, so the registry lists no facilitator there and the list says why instead of 'Nothing here yet'.
      if (ctx.isPrivate) {
        typeListView.leave?.()
        replaceChildren(root,
          h('h2', { className: 'type-title', textContent: info.label }),
          h('p', { className: 'type-blurb', textContent: info.blurb }),
          h('div', { className: 'empty-state compact payments-private' }, h('strong', { textContent: PRIVATE_PAYMENTS })))
        return
      }
      typeListView.render(root, info, { ...ctx, snapshot: withOrderedFacilitators(ctx.snapshot) }, place)
      if (held === null || held.snapshot !== ctx.snapshot) ask(ctx)
      if (held?.answer !== undefined) root.append(paymentRulesSection(ctx, held.answer, () => { ask(ctx) }))
    },
    leave: () => {
      typeListView.leave?.()
      forgetDrafts()
      held = null
      latest += 1
    },
    // The rules below the list wear no mark.
    remark: (snapshot, info) => typeListView.remark?.(withOrderedFacilitators(snapshot), info) === true
  }
}
