// Which extension's call is running, read from inside the shell callbacks that call reaches.
import { AsyncLocalStorage } from 'node:async_hooks'

const calling = new AsyncLocalStorage<string>()

/** The extension whose call is running, kept across its awaits and apart from calls beside it. Undefined outside a call and in a toolbar's. */
export function callingExtensionId (): string | undefined {
  return calling.getStore()
}

/** Runs `run`, and everything it goes on to await, as a call of `extensionId`. */
export function asCallingExtension<T> (extensionId: string, run: () => T): T {
  return calling.run(extensionId, run)
}
