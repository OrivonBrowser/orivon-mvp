// Windows, tabs and a session for the record's tests. A destroyed one throws on every read, as Electron's do.
import { EventEmitter } from 'node:events'
import { vi } from 'vitest'

let nextId = 1

export const contentsById = new Map<number, unknown>()

function gone (): never {
  throw new TypeError('Object has been destroyed')
}

export class FakeWindow extends EventEmitter {
  destroyed = false
  focused = false
  readonly #id = nextId++
  get id (): number { return this.destroyed ? gone() : this.#id }
  isDestroyed (): boolean { return this.destroyed }
  isFocused (): boolean { return this.destroyed ? gone() : this.focused }
  readonly destroy = vi.fn(() => { this.destroyed = true; this.emit('closed') })
  /** Ends with no event at all. */
  vanish (): void { this.destroyed = true }
}

export class FakeTab extends EventEmitter {
  destroyed = false
  readonly #id = nextId++
  readonly #session: unknown
  constructor (session: unknown) {
    super()
    this.#session = session
    contentsById.set(this.#id, this)
  }

  get id (): number { return this.destroyed ? gone() : this.#id }
  get session (): unknown { return this.destroyed ? gone() : this.#session }
  isDestroyed (): boolean { return this.destroyed }
  end (): void { this.destroyed = true; this.emit('destroyed') }
  /** Ends before any event says so. */
  vanish (): void { this.destroyed = true }
}
