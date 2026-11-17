// What the Swarm package page knows of the node the person named for publishing to Swarm: the view main last gave, what the last action said, and what has been typed
// and not sent. Main alone decides whether an address is kept, where the token goes and which node publishes; this part only asks and shows. The token
// is held here only while it is typed, and is dropped once a check has kept it.
import type { OwnNodeReply, OwnNodeView } from '../../../main/swarm-publish/own-node/service.js'
import type { OrivonInternal } from '../../../renderer/pages/shared/bridge.js'
import type { SettingsPart } from '../../../renderer/pages/settings/settings-parts.js'

interface Unavailable { readonly unavailable: string }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isUnavailable = (reply: unknown): reply is Unavailable => isObject(reply) && typeof reply['unavailable'] === 'string'
const isView = (reply: unknown): reply is OwnNodeView => isObject(reply) && typeof reply['named'] === 'boolean' && typeof reply['words'] === 'string'
const isReply = (reply: unknown): reply is OwnNodeReply => isObject(reply) && typeof reply['ok'] === 'boolean' && typeof reply['words'] === 'string' && isView(reply['view'])

const NO_ANSWER = 'This page could not reach the browser. Try again.'

export class SwarmOwnNodePart implements SettingsPart {
  /** Null until main has answered. */
  view: OwnNodeView | null = null
  /** A private window names no node: it would show that this computer does. */
  isPrivate = false
  /** What the last action said, in main's words. */
  message: { readonly ok: boolean, readonly words: string } | undefined
  busy = false
  private address: string | undefined
  private token = ''

  constructor (private readonly bridge: OrivonInternal, private readonly notify: () => void) {}

  async load (): Promise<void> {
    this.take(await this.bridge.request('swarmOwnNode', { type: 'view' }))
  }

  /** The address in the box: what the person typed, or else the node that is kept. */
  addressShown (): string { return this.address ?? this.view?.url ?? '' }
  typedAddress (text: string): void { this.address = text }
  typedToken (text: string): void { this.token = text }

  async check (): Promise<void> { await this.send({ type: 'check', url: this.addressShown(), token: this.token }, true) }
  async choose (node: 'builtin' | 'own'): Promise<void> { await this.send({ type: 'choose', node }, false) }
  async forget (): Promise<void> { await this.send({ type: 'forget' }, false) }

  private async send (command: object, isCheck: boolean): Promise<void> {
    this.busy = true
    this.message = undefined
    this.notify()
    let reply: unknown
    try {
      reply = await this.bridge.request('swarmOwnNode', command)
    } catch {
      reply = undefined
    }
    this.busy = false
    if (!this.take(reply, isCheck)) this.message = { ok: false, words: NO_ANSWER }
    this.notify()
  }

  /** Whether main's reply was one this part understands. */
  private take (reply: unknown, isCheck = false): boolean {
    if (isUnavailable(reply)) {
      this.isPrivate = reply.unavailable === 'private'
      return this.isPrivate
    }
    if (isReply(reply)) {
      this.view = reply.view
      // The view's sentence is on the page already: a message that only repeats it would say it twice.
      this.message = reply.ok && reply.words === reply.view.words ? undefined : { ok: reply.ok, words: reply.words }
      if (reply.ok) {
        this.address = undefined
        if (isCheck) this.token = ''
      }
      return true
    }
    if (!isView(reply)) return false
    this.view = reply
    return true
  }
}
