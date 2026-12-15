// What the question for a wallet code does while it is open: an installed Account that answers its first list after the question was drawn, or
// whose first list failed and is read again meanwhile, is offered in it, and so is the wallet's first offer when it came after the question
// stopped waiting for it, with the switch for an address of the site's own that a question drawn with its offer has. Listening for the
// change is what makes the wallet read that list again. The wallet says when its Accounts changed, the prompt asks it for its offer again,
// and when the question would now read differently the open question is changed to read so (`../shell/question/ask-question.ts`'s
// `follow`). Nothing is picked for the person: what they picked stays while the entry stays, and an answer given before the change is the
// one that stands.
import type { AskOptions } from '../shell/question/ask-question.js'
import type { QuestionChange, QuestionSpec } from '../shell/question/question-spec.js'
import type { ConnectOffer, WalletConnect } from '../wallet/wallet-connect.js'

/** The parts of a question that follow the offer: the lines, the list and its heading, and the switch for an address of the site's own. */
const changeOf = (spec: QuestionSpec): QuestionChange => ({ detail: spec.detail, facts: spec.facts, options: spec.options, optionsLabel: spec.optionsLabel, checkboxLabel: spec.checkboxLabel })

const sameChange = (a: QuestionChange, b: QuestionChange): boolean => JSON.stringify(a) === JSON.stringify(b)

export interface FollowedOffer {
  /** The offer the open question was last drawn from: the one an answer is settled with, since its entries are the ones the panel showed. Undefined while the question has been drawn with none: an answer then settles nothing with the wallet. */
  readonly current: () => ConnectOffer | undefined
  /** What `askCaller` is given, to change the open question when the offer changes. */
  readonly follow: NonNullable<AskOptions['follow']>
}

export interface FollowDeps {
  readonly wallet: WalletConnect | undefined
  /** The offer the question was drawn from, and the question as it was drawn. */
  readonly drawn: { readonly offer: ConnectOffer | undefined, readonly spec: QuestionSpec }
  /** The wallet's offer as it stands now, or undefined when it has none, is slow or fails. */
  readonly again: () => Promise<ConnectOffer | undefined>
  /** The question the prompt would draw from `offer`. */
  readonly specOf: (offer: ConnectOffer) => QuestionSpec
}

/**
 * Follows the wallet's Accounts for a question drawn from `drawn.offer`, which is undefined for one drawn with none: the question looks at the wallet once as it starts to listen,
 * and again at each change, so it gains its offer whether the wallet's first read ended before or after. Nothing to follow when the wallet cannot say its Accounts changed.
 */
export function followOffer ({ wallet, drawn, again, specOf }: FollowDeps): FollowedOffer | undefined {
  const listen = wallet?.onAccountsChange?.bind(wallet)
  if (listen === undefined) return undefined
  let offer = drawn.offer
  let spec = drawn.spec
  return {
    current: () => offer,
    follow: (change) => {
      // One look at the wallet after another, each from what the wallet says then: a change that comes while one is under way is looked at once it is over.
      let turn: Promise<void> = Promise.resolve()
      const look = async (): Promise<void> => {
        const next = await again()
        if (next === undefined) return
        const nextSpec = specOf(next)
        if (sameChange(changeOf(spec), changeOf(nextSpec))) return
        // Only a question that took the change was drawn from `next`, so only then is `next` the offer an answer is settled with.
        if (change(changeOf(nextSpec))) { offer = next; spec = nextSpec }
      }
      const queue = (): void => {
        turn = turn.then(look).catch((error: unknown) => { console.error('[consent] the question could not follow the wallet\'s Accounts:', error) })
      }
      const stop = listen(queue)
      // A question drawn with no offer stopped waiting for it while the wallet was still reading: the wallet may have said its Accounts changed in that time, before anything listened,
      // and it does not say so twice, so the question looks once as it starts to listen.
      if (offer === undefined) queue()
      return stop
    }
  }
}
