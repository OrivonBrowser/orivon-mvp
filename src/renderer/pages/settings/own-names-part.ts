// The ways of writing addresses as main reports them: the person's own and the kinds the integrations bring. Changes go to main and come back as
// `ownNames.changed`; the kinds follow the integrations.
import type { OrivonInternal } from '../shared/bridge.js'
import type { Draft, Refusal } from './own-names-form.js'
import type { SettingsPart } from './settings-parts.js'

export interface OwnNameRow extends Draft {
  readonly id: string
}

export interface NameKind {
  readonly sample: string
  readonly by: string
  /** The integration's row in the registry, for its page. */
  readonly row: string
}

export interface Example {
  readonly written: string
  readonly opens: string
}

interface ListReply {
  readonly names: readonly OwnNameRow[]
  readonly kinds: readonly NameKind[]
  readonly isPrivate: boolean
}

type Answer = { readonly ok: true } | ({ readonly ok: false } & Refusal)

const isAnswer = (value: unknown): value is Answer => typeof value === 'object' && value !== null && typeof (value as { ok?: unknown }).ok === 'boolean'

export class OwnNamesPart implements SettingsPart {
  names: readonly OwnNameRow[] = []
  kinds: readonly NameKind[] = []
  isPrivate = false

  constructor (private readonly bridge: OrivonInternal, private readonly changed: () => void, private readonly show: (section: string, rest: string) => void) {}

  /** Says nothing of what it read: the page draws once every part has loaded. */
  async load (): Promise<void> {
    await this.refresh()
  }

  handle (topic: string): boolean {
    if (topic === 'ownNames.changed') { this.follow(); return true }
    // Read, never taken: others follow the integrations too.
    if (topic === 'integrations.changed') this.follow()
    return false
  }

  /** Redraws the page only for a list that differs: the integrations change in bursts, and a redraw replaces every row of whatever section is open. */
  private follow (): void {
    void this.refresh().then((differs) => { if (differs) this.changed() }, () => {})
  }

  /** Whether main's answer differs from what was held. */
  private async refresh (): Promise<boolean> {
    const reply = await this.bridge.request('own-names', { type: 'list' }) as ListReply | undefined
    if (reply === undefined) return false
    const before = JSON.stringify([this.names, this.kinds, this.isPrivate])
    this.names = reply.names
    this.kinds = reply.kinds
    this.isPrivate = reply.isPrivate
    return JSON.stringify([this.names, this.kinds, this.isPrivate]) !== before
  }

  /** Null when main took it, else why not. */
  async add (draft: Draft): Promise<Refusal | null> {
    return await this.send({ type: 'add', ...draft })
  }

  async update (id: string, draft: Draft): Promise<Refusal | null> {
    return await this.send({ type: 'update', id, ...draft })
  }

  async remove (id: string): Promise<Refusal | null> {
    return await this.send({ type: 'remove', id })
  }

  async example (draft: Draft): Promise<Example | null> {
    return (await this.bridge.request('own-names', { type: 'example', ...draft }) as Example | null | undefined) ?? null
  }

  manage (row: string): void {
    this.show('integrations', `/entry/${encodeURIComponent(row)}`)
  }

  private async send (command: object): Promise<Refusal | null> {
    const answer = await this.bridge.request('own-names', command)
    if (!isAnswer(answer)) return { reason: 'not-found' }
    return answer.ok ? null : answer
  }
}
