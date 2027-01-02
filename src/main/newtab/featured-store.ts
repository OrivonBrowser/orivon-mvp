// One profile's featured apps as the person arranged them, in <userData>/new-tab.json. A private session passes no path and keeps
// them in memory. Read once, synchronously: the file is a few kilobytes and the first tab asks for it at once.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileBehind } from '../../broker/adapters/write-behind.js'
import { arrange, giveNewcomerPin, parseState, serializeState, type FeaturedState } from './featured-state.js'

export class FeaturedStore {
  private state: FeaturedState | undefined
  private readonly listeners = new Set<() => void>()

  constructor (private readonly filePath: string | null) {}

  get (): FeaturedState {
    this.state ??= this.read()
    return this.state
  }

  /** Puts `appIdOrUrl` (an app's id, or its address) first in this profile's dock, and reports whether it did. `name` is what its tile says when the app is not among the shipped entries. It does nothing once the profile was given an app, whether the person kept it or removed it. */
  setNewcomerPin (appIdOrUrl: string, name?: string): boolean {
    const before = this.get()
    this.change(giveNewcomerPin(before, appIdOrUrl, name))
    return this.get() !== before
  }

  /** Keeps the arrangement a new tab sent, as far as it is one. */
  arrange (sent: unknown): void { this.change(arrange(this.get(), sent)) }

  /** Called after each change, so that the other new tabs draw it too. */
  onChange (listener: () => void): void { this.listeners.add(listener) }

  private change (next: FeaturedState): void {
    if (next === this.get() || serializeState(next) === serializeState(this.get())) return
    this.state = next
    this.write()
    for (const listener of this.listeners) listener()
  }

  private read (): FeaturedState {
    if (this.filePath === null) return parseState(null)
    try {
      return parseState(JSON.parse(readFileSync(this.filePath, 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[orivon] the new-tab file is unreadable, starting from none:', error)
      return parseState(null)
    }
  }

  /** Never throws: the choice already holds in memory for this run. */
  private write (): void {
    if (this.filePath === null) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      writeFileBehind(this.filePath, serializeState(this.get()))
    } catch (error) {
      console.error('[orivon] could not save the new-tab choices:', error)
    }
  }
}
