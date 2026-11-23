// What the IPFS package page knows of the pinning service: the view main last gave (a host name and whether the connection outlives this run, never the token), the
// words main refused the last attempt with, and whether one is under way. Main alone checks the address and the token; this part only asks and shows.
import type { PinningView } from '../main/pinning/pinning-connection.js'
import type { SetupField } from '../main/pinning/pinning-setup.js'
import type { OrivonInternal } from '../../../renderer/pages/shared/bridge.js'
import type { SettingsPart } from '../../../renderer/pages/settings/settings-parts.js'

export interface PinningProblem {
  readonly field: SetupField
  readonly reason: string
}

const isView = (reply: unknown): reply is PinningView => typeof reply === 'object' && reply !== null && typeof (reply as PinningView).set === 'boolean' && typeof (reply as PinningView).persistent === 'boolean'

function problemOf (reply: unknown): PinningProblem | undefined {
  if (typeof reply !== 'object' || reply === null || (reply as { ok?: unknown }).ok !== false) return undefined
  const { field, reason } = reply as { field?: unknown, reason?: unknown }
  return typeof field === 'string' && typeof reason === 'string' ? { field: field as SetupField, reason } : undefined
}

export class PinningPart implements SettingsPart {
  /** Null until main has answered. */
  view: PinningView | null = null
  problem: PinningProblem | undefined
  /** A connection is being checked: the service is being asked. */
  busy = false
  /** What the person typed in the two address fields, kept so a refusal does not empty them. The token is never kept here. */
  draft = { url: '', gateway: '' }

  constructor (private readonly bridge: OrivonInternal, private readonly notify: () => void) {}

  async load (): Promise<void> {
    const reply = await this.bridge.request('pinning', { type: 'view' })
    if (isView(reply)) this.view = reply
  }

  handle (topic: string, payload: unknown): boolean {
    if (topic !== 'pinning.changed') return false
    if (isView(payload)) { this.view = payload; this.notify() }
    return true
  }

  async connect (url: string, gateway: string, token: string): Promise<void> {
    this.busy = true
    this.problem = undefined
    this.draft = { url, gateway }
    this.notify()
    await this.send({ type: 'connect', url, gateway, token })
  }

  async forget (): Promise<void> {
    this.problem = undefined
    await this.send({ type: 'forget' })
  }

  private async send (command: object): Promise<void> {
    try {
      const reply = await this.bridge.request('pinning', command)
      const problem = problemOf(reply)
      if (problem !== undefined) this.problem = problem
      else if (typeof reply === 'object' && reply !== null && isView((reply as { view?: unknown }).view)) {
        this.view = (reply as { view: PinningView }).view
        this.draft = { url: '', gateway: '' }
      }
    } catch {
      this.problem = { field: 'service', reason: 'the browser did not answer' }
    }
    this.busy = false
    this.notify()
  }
}
