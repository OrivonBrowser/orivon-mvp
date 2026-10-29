// Holds the redraws that arrive from elsewhere while the page must keep its nodes: a row being dragged is a node
// the pointer is moving, and a redraw would replace it under the gesture. The latest redraw asked for runs once
// the last hold is released; one asked for with nothing held runs at once.

export class RedrawGate {
  private holds = 0
  private pending: (() => void) | null = null

  /** Holds redraws until the returned release is called. Releasing twice releases once. */
  hold (): () => void {
    this.holds += 1
    let released = false
    return () => {
      if (released) return
      released = true
      this.holds -= 1
      this.flush()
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
    draw()
  }

  private flush (): void {
    if (this.holds > 0 || this.pending === null) return
    const draw = this.pending
    this.pending = null
    draw()
  }
}
