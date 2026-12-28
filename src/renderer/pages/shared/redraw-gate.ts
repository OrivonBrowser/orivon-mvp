// Holds the redraws that arrive while the page must keep its nodes: a row being dragged or a button being pressed
// (press-hold.ts) is a node under the pointer, and a redraw would replace it under the gesture. The latest redraw asked for runs once
// the last hold is released; one asked for with nothing held runs at once.

export type Release = (later?: (flush: () => void) => void) => void

export class RedrawGate {
  private holds = 0
  private pending: (() => void) | null = null

  /**
   * Holds redraws until the returned release is called. Releasing twice releases once. `later` puts off the redraw that waited, and
   * no other: one asked for after the release runs at once, in its place.
   */
  hold (): Release {
    this.holds += 1
    let released = false
    return (later = (flush) => { flush() }) => {
      if (released) return
      released = true
      this.holds -= 1
      later(() => { this.flush() })
    }
  }

  get held (): boolean {
    return this.holds > 0
  }

  /** Runs `draw` now, or after the last hold; a draw waiting is replaced by the newer one. */
  request (draw: () => void): void {
    if (this.holds > 0) {
      this.pending = draw
      return
    }
    this.pending = null
    draw()
  }

  private flush (): void {
    if (this.holds > 0 || this.pending === null) return
    const draw = this.pending
    this.pending = null
    draw()
  }
}
