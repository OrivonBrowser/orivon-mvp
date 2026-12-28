// What the package's own page knows of the node the person named for publishing to Swarm: the view the node's page last gave, what the last action said, and what has been typed and not sent. The node's page alone
// decides whether an address is kept, where the token goes and which node publishes; this only asks and shows. The token is held here only while it is typed, and only for the address it was typed with: it is
// dropped once a check has been sent, whatever the answer, and as soon as the address changes. No DOM.
import type { Said } from '../gui-channel.js'
import type { OwnNodeView } from '../publisher/own-node/view.js'
import type { NodeKind } from '../publisher/ports.js'
import type { GuiClient, Outcome } from './client.js'
import { NODE_SILENT } from './words.js'

type Acts = Pick<GuiClient, 'check' | 'choose' | 'forget'>

export class OwnNodeForm {
  /** Null until the node's page has answered. */
  view: OwnNodeView | null = null
  /** What the last action said, in the node's page's words. */
  message: Said | undefined
  busy = false
  private address: string | undefined
  private token = ''
  /** The address in the box when the token was typed: the only address the token may go to. */
  private tokenFor: string | undefined

  constructor (private readonly acts: Acts, private readonly notify: () => void) {}

  /** The node as the page holds it now: after a look, or after a change any page made. */
  take (view: OwnNodeView): void {
    this.view = view
    this.notify()
  }

  /** The address in the box: what the person typed, or else the node that is kept. */
  addressShown (): string { return this.address ?? this.view?.url ?? '' }

  typedAddress (text: string): void {
    this.address = text
    if (this.tokenFor !== text) this.dropToken()
  }

  typedToken (text: string): void {
    this.token = text
    this.tokenFor = text === '' ? undefined : this.addressShown()
  }

  /** Whether a token is held for the address in the box. The box that draws the token is emptied when it is not. */
  holdsToken (): boolean { return this.token !== '' }

  async check (): Promise<void> {
    const url = this.addressShown()
    const token = this.tokenFor === url ? this.token : ''
    // The box that took the token is drawn empty again once the ask is sent, so the token goes with this one check and never to another address.
    this.dropToken()
    await this.send(async () => await this.acts.check(url, token))
  }

  async choose (node: NodeKind): Promise<void> { await this.send(async () => await this.acts.choose(node)) }
  async forget (): Promise<void> { await this.send(async () => await this.acts.forget()) }

  private dropToken (): void {
    this.token = ''
    this.tokenFor = undefined
  }

  private async send (act: () => Promise<Outcome>): Promise<void> {
    this.busy = true
    this.message = undefined
    this.notify()
    const outcome = await act()
    this.busy = false
    if (!outcome.ok) {
      this.message = { ok: false, words: outcome.reason ?? NODE_SILENT }
    } else {
      this.view = outcome.view.own
      // The view's sentence is on the page already: a message that only repeats it would say it twice.
      this.message = outcome.said === undefined || (outcome.said.ok && outcome.said.words === outcome.view.own.words) ? undefined : outcome.said
      if (outcome.said?.ok === true) this.address = undefined
    }
    this.notify()
  }
}
