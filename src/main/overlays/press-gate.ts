// The pointer half of a guarded answer, shared by the question panel and the install sheet: a button answers only once the pointer or the keyboard's
// focus has arrived on it after the guard, and one that needs two presses answers on the second, within `windowMs` of the first. Pure over the clock.

export type PressKind =
  /** The pointer or the focus is not on the button since the guard ended: nothing is answered, and the page says how to arrive. */
  | 'unarmed'
  /** The first of two presses: the button waits for the second. */
  | 'first'
  | 'second'

export interface PressGate<K> {
  /** The pointer or the focus arrived on `key`. The caller has checked that the guard is over: an arrival inside it arms nothing. */
  readonly arrive: (key: K) => void
  /** The pointer or the focus left `key`; it is no longer armed and its first press is taken back. */
  readonly leave: (key: K) => void
  /** Forgets the arrival and the first press: a key was typed, the panel moved or was shown again. */
  readonly disarm: () => void
  /** Takes the first press back and leaves the arrival: a switch moved, so the two presses must confirm the same rows. */
  readonly forgetFirst: () => void
  readonly isArmed: (key: K) => boolean
  /** What a press of `key` is. A first press is remembered; the second answers. */
  readonly press: (key: K) => PressKind
}

/**
 * `windowMs` is how long a first press waits for its second. `minGapMs` is how soon after a first press a second may come: a press nearer than that
 * is another first press, so a run of presses made as fast as the hand can click never ends in an answer. The question panel has none (0).
 */
export function createPressGate<K> (now: () => number, windowMs: number, minGapMs = 0): PressGate<K> {
  let armed: K | null = null
  let first: { readonly key: K, readonly at: number } | null = null
  return {
    arrive: (key) => {
      // Arriving again while armed is the same pointer moving inside the button: the first press stands.
      if (armed !== key) first = null
      armed = key
    },
    leave: (key) => {
      if (armed === key) { armed = null; first = null }
    },
    disarm: () => { armed = null; first = null },
    forgetFirst: () => { first = null },
    isArmed: (key) => armed === key,
    press: (key) => {
      if (armed !== key) return 'unarmed'
      const age = first === null || first.key !== key ? Infinity : now() - first.at
      if (age > windowMs || age < minGapMs) {
        first = { key, at: now() }
        return 'first'
      }
      return 'second'
    }
  }
}
