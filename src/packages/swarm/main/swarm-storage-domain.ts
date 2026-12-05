// What the Swarm package's page may ask about storage on Swarm: the wallet and the batches, a quote, and a purchase. The confirmation of a purchase is
// drawn by the browser over the page that asked (a button the page cannot press for the person), and only a button pressed answers it yes.
import type { InternalCaller, InternalDomain } from '../../../main/pages/internal-ipc.js'
import type { QuestionResult, QuestionSpec } from '../../../main/shell/question/question-spec.js'
import type { PurchaseFacts, SwarmStorage } from '../../../main/verifier/swarm-storage.js'

export interface StorageDomainDeps {
  readonly storage: SwarmStorage
  /** A private window has no storage of its own to buy: it would show that this computer has a node wallet. */
  readonly isPrivate: boolean
  /** Whether an earlier version's node wallet was left where it was, because the move into the node's page failed. */
  readonly earlierWalletLeft: () => boolean
  readonly ask: (caller: InternalCaller, spec: QuestionSpec) => Promise<QuestionResult>
}

const BUY = 0
const CANCEL = 1

/** The question that stands between the person and the payment: what is bought, what it costs, from where, and that it cannot be taken back. */
export function purchaseQuestion (facts: PurchaseFacts): QuestionSpec {
  return {
    kind: 'confirm',
    title: 'Buy storage on Swarm?',
    message: "This pays for storage with the money in the Swarm node's wallet. It cannot be refunded or cancelled once it is sent.",
    facts: [`Size: ${facts.size}`, `Lasts: ${String(facts.days)} days`, `Cost: ${facts.cost}, and up to ${facts.fees} in fees`, `Paid from: ${facts.wallet}`],
    warning: true,
    buttons: ['Buy storage', 'Cancel'],
    cancelId: CANCEL,
    guarded: [BUY],
    focus: CANCEL
  }
}

function fieldsOf (command: unknown): { type?: unknown, size?: unknown, days?: unknown } {
  return typeof command === 'object' && command !== null ? command as { type?: unknown, size?: unknown, days?: unknown } : {}
}

export function swarmStorageDomain (deps: StorageDomainDeps): InternalDomain {
  return {
    pages: ['package-gui'],
    handle: async (command, caller) => {
      const { type, size, days } = fieldsOf(command)
      if (type !== 'view' && type !== 'read' && type !== 'start' && type !== 'quote' && type !== 'buy') return undefined
      if (deps.isPrivate) return { unavailable: 'private' }
      switch (type) {
        // The first look says, when it is so, that the wallet of an earlier version's node was left where it was: the page then tells the person.
        case 'view': return deps.earlierWalletLeft() ? { ...deps.storage.view(), earlierWalletLeft: true } : deps.storage.view()
        case 'read': return await deps.storage.read()
        case 'start': return await deps.storage.start()
        default: {
          if (typeof size !== 'string' || typeof days !== 'number' || !Number.isInteger(days)) return undefined
          if (type === 'quote') return await deps.storage.quote(size, days)
          return await deps.storage.buy(size, days, async (facts) => {
            const answer = await deps.ask(caller, purchaseQuestion(facts))
            return answer.clicked === true && answer.response === BUY
          })
        }
      }
    }
  }
}
