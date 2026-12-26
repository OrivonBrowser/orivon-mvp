// Which extension's call is running, read from inside the shell callbacks that call reaches.

/** The extension whose call is running, kept across its awaits and apart from calls beside it. Undefined outside a call and in a toolbar's. */
export function callingExtensionId (): string | undefined {
  throw new Error('not built yet')
}
