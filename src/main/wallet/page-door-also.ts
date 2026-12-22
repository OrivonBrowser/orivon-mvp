// What a door's `ask` step adds to the question it has the browser put: other addresses the answer to the page will carry, so the question names every one. The words are the
// Crypto's and are drawn under its name; they are kept only for the time of the question, and change no grant.
import type { AlsoLine } from './page-door-run.js'

export interface NotedLine extends AlsoLine { readonly by: string }

export interface DoorAlso {
  /** Notes that the question for `principal` and `code` also names `lines`, said by `by`. Returns the end of the note. */
  readonly note: (principal: string, code: string, by: string, lines: readonly AlsoLine[]) => () => void
  readonly lines: (principal: string, code: string) => readonly NotedLine[]
}

export function createDoorAlso (): DoorAlso {
  const held = new Map<string, Set<readonly NotedLine[]>>()
  const keyOf = (principal: string, code: string): string => `${principal}\n${code}`
  return {
    note (principal, code, by, lines) {
      const key = keyOf(principal, code)
      const notes = held.get(key) ?? new Set<readonly NotedLine[]>()
      held.set(key, notes)
      const mine = lines.map((line) => ({ ...line, by }))
      notes.add(mine)
      return () => {
        notes.delete(mine)
        if (notes.size === 0 && held.get(key) === notes) held.delete(key)
      }
    },
    lines: (principal, code) => [...(held.get(keyOf(principal, code)) ?? [])].at(-1) ?? []
  }
}
