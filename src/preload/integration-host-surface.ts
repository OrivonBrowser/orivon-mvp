// What `window.orivonIntegration` is made of, with no Electron in it: which document the preload is declared to run in,
// and the members the host document is handed. Everything the page can call is a closure over state that stays in the
// isolated world (T17); nothing here keeps a reference the page could reach.
import type { OrivonErrorCode } from '../contracts/errors.js'
import { toOrivonError } from './orivon-error.js'

/** The slice of a `MessagePort` the host keeps. */
export interface ChannelEnd {
  start: () => void
  close: () => void
}

/** The most functions one code's implementation may carry; a module defines a handful. */
const MAX_FUNCTIONS = 64
const MAX_CODE_LENGTH = 128

/** The address the launch argument names, or undefined when there is none. */
export function declaredEntry (argv: readonly string[], prefix: string): string | undefined {
  const argument = argv.find((candidate) => candidate.startsWith(prefix))
  return argument === undefined ? undefined : argument.slice(prefix.length)
}

/** Whether this document is exactly the entry the host was declared to run; anything else gets no surface. */
export function isDeclaredEntry (href: string, entry: string | undefined): boolean {
  if (entry === undefined || entry === '') return false
  try {
    return new URL(entry).href === href
  } catch {
    return false
  }
}

const refusal = (code: OrivonErrorCode, message: string): ReturnType<typeof toOrivonError> => toOrivonError(code, { message })

export interface HostRuntime {
  /** The members exposed to the page: `version`, `provide` and `use`. */
  readonly surface: {
    readonly version: 0
    readonly provide: (code: unknown, implementation: unknown) => void
    readonly use: (...args: unknown[]) => Promise<never>
  }
  /** Keeps the one end of the channel the browser hands over; a second one is closed unread. True when it was kept. */
  readonly accept: (port: ChannelEnd) => boolean
  /** The codes the page has provided, with the functions it gave. */
  readonly provided: () => ReadonlyMap<string, Readonly<Record<string, unknown>>>
}

/**
 * The runtime of one host document. The page can provide a code once, and cannot reach the channel. The inbound channel that
 * calls the provided functions and carries `use` arrives with the channel's own protocol; until then `use` answers
 * `unavailable` and a provided function is held, not called.
 */
export function createHostRuntime (): HostRuntime {
  const provided = new Map<string, Readonly<Record<string, unknown>>>()
  let held: ChannelEnd | undefined

  return {
    surface: {
      version: 0,
      provide: (code, implementation) => {
        if (typeof code !== 'string' || code.length === 0 || code.length > MAX_CODE_LENGTH) throw refusal('invalid', 'provide takes a standard code')
        if (typeof implementation !== 'object' || implementation === null || Array.isArray(implementation)) throw refusal('invalid', 'provide takes an object of functions')
        const names = Object.keys(implementation)
        if (names.length === 0 || names.length > MAX_FUNCTIONS) throw refusal('invalid', 'provide takes between one and 64 functions')
        const functions: Record<string, unknown> = {}
        for (const name of names) {
          const member = (implementation as Record<string, unknown>)[name]
          if (typeof member !== 'function') throw refusal('invalid', `${name} is not a function`)
          functions[name] = member
        }
        if (provided.has(code)) throw refusal('invalid', `${code} was provided already`)
        provided.set(code, Object.freeze(functions))
      },
      use: async () => {
        await Promise.resolve()
        throw refusal('unavailable', 'the browser has not connected this integration to its codes')
      }
    },
    accept: (port) => {
      if (held !== undefined) {
        port.close()
        return false
      }
      held = port
      port.start()
      return true
    },
    provided: () => provided
  }
}
