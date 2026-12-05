// Tells the parts of the browser that remember something about what was published that a Delete or a clear of cached data changed it, without those parts
// importing the verifier: what keeps the node running looks again at what the node still publishes after announces or keys went, and what the person said
// yes to is dropped when cached data is cleared. A listener that throws never reaches the forget that told it. Durable: no Electron.

type Listener = () => void

export class ForgetEvents {
  readonly #changed = new Set<Listener>()
  readonly #clearing = new Set<Listener>()
  readonly #saltReplaced = new Set<Listener>()
  readonly #cleared = new Set<Listener>()

  /** Announces or lasting addresses were removed from the node. Returns the unsubscribe. */
  onChanged (listener: Listener): () => void {
    this.#changed.add(listener)
    return () => { this.#changed.delete(listener) }
  }

  /** Cached data is about to be cleared, before anything is deleted or the salt is replaced: what must be written down so a quit in the middle still finishes the clear. Returns the unsubscribe. */
  onClearing (listener: Listener): () => void {
    this.#clearing.add(listener)
    return () => { this.#clearing.delete(listener) }
  }

  /** The salt every stamp is made with was replaced by a clear in progress, before the clear is over: what the clear retires is every stamp named until now. Returns the unsubscribe. */
  onSaltReplaced (listener: Listener): () => void {
    this.#saltReplaced.add(listener)
    return () => { this.#saltReplaced.delete(listener) }
  }

  /** Cached data was cleared: the node's database is gone, and with it every announce. Returns the unsubscribe. */
  onCleared (listener: Listener): () => void {
    this.#cleared.add(listener)
    return () => { this.#cleared.delete(listener) }
  }

  changed (): void {
    tell(this.#changed)
  }

  clearing (): void {
    tell(this.#clearing)
  }

  saltReplaced (): void {
    tell(this.#saltReplaced)
  }

  cleared (): void {
    tell(this.#cleared)
  }
}

function tell (listeners: ReadonlySet<Listener>): void {
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch (error) {
      console.error('[verifier] a listener of a forget failed:', error)
    }
  }
}

/** The process's own. */
export const forgetEvents = new ForgetEvents()
