// The watch over a port that owes an answer. The transport loses a message in silence, so an answer that never comes has to end the wait;
// but a browser that is busy, or stopped for a while, is silent too, and its connections stand. The two are told apart by asking the
// browser something else: while that has no answer either, the wait goes on.

export interface SilenceOptions {
  /** How long the port may owe an answer before the browser is asked, and between two questions. */
  readonly ms: number
  /** Settles, either way, once the browser has answered anything at all. Absent, one silence is enough. */
  readonly browserAnswers?: (() => Promise<unknown>) | undefined
  /** The port is dead: the browser answered twice, `ms` apart, and the port said nothing before, between or since. */
  readonly onDead: () => void
}

export interface SilenceWatch {
  /** Something is owed from now on, or the port has just said something and owes more. */
  readonly restart: () => void
  /** Nothing is owed. */
  readonly stop: () => void
  readonly running: () => boolean
}

export function watchSilence ({ ms, browserAnswers, onDead }: SilenceOptions): SilenceWatch {
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Moves on with every restart, stop and answer, so that a question asked before means nothing any more. */
  let turn = 0
  let answered = false

  function arm (): void {
    timer = setTimeout(expired, ms)
    timer.unref?.()
  }
  function clear (): void {
    turn += 1
    clearTimeout(timer)
    timer = undefined
  }
  function expired (): void {
    if (browserAnswers === undefined) { clear(); onDead(); return }
    const asked = turn
    const heard = (): void => {
      if (asked !== turn) return
      clear()
      if (answered) { onDead(); return }
      answered = true
      arm()
    }
    // The question can be lost as well, so it is asked again until one is answered.
    arm()
    browserAnswers().then(heard, heard)
  }

  return {
    restart: () => { clear(); answered = false; arm() },
    stop: clear,
    running: () => timer !== undefined
  }
}
