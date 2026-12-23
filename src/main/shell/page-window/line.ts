// The questions waiting for one tab: one is asked at a time, a few wait, and past that the open is refused.
// Ending the line (the page moved on, the tab closed) refuses every one of them. No Electron import.

/** How many opens may wait behind the one being asked. */
export const MAX_WAITING = 3

export interface Open {
  /** Asks the person; aborting `signal` answers as a refusal. */
  readonly ask: (signal: AbortSignal) => Promise<boolean>
  readonly allow: () => void
  readonly refuse: () => void
}

interface Entry { readonly open: Open, readonly abort: AbortController }

export class QuestionLine {
  private readonly entries: Entry[] = []

  /** Whether another open may join: the one asked and `MAX_WAITING` behind it. */
  hasRoom (): boolean { return this.entries.length <= MAX_WAITING }

  /** Returns a way to drop this one open (the page closed itself), or undefined when the line is full: the open is then refused. */
  add (open: Open): (() => void) | undefined {
    if (!this.hasRoom()) { open.refuse(); return undefined }
    const entry: Entry = { open, abort: new AbortController() }
    this.entries.push(entry)
    if (this.entries.length === 1) void this.run().catch((error: unknown) => { console.error('[shell] the line of new window questions failed:', error) })
    return () => { this.drop(entry) }
  }

  end (): void {
    for (const entry of [...this.entries].reverse()) this.drop(entry)
  }

  private drop (entry: Entry): void {
    const at = this.entries.indexOf(entry)
    if (at === -1) return
    // The one being asked leaves through its own answer: aborting it is that answer.
    if (at > 0) { this.entries.splice(at, 1); entry.open.refuse(); return }
    entry.abort.abort()
  }

  private async run (): Promise<void> {
    while (this.entries.length > 0) {
      const entry = this.entries[0] as Entry
      let allowed = false
      try {
        allowed = await entry.open.ask(entry.abort.signal) && !entry.abort.signal.aborted
      } catch (error) {
        console.error('[shell] asking about a new window failed:', error)
      }
      this.entries.shift()
      try {
        if (allowed) entry.open.allow()
        else entry.open.refuse()
      } catch (error) {
        console.error('[shell] answering a new window failed:', error)
      }
    }
  }
}
