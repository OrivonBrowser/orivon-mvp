// What `session.resolveHost` says, as a `DirectLookup` (`relay-opener.ts`) reads it: the addresses, an empty answer for a name Chromium's resolver says does not exist, and a rejection for any
// other failure. Electron rejects `resolveHost` with the Chromium error's name as the message, `net::ERR_NAME_NOT_RESOLVED` for a name no DNS has, and a name of its own for a lookup that did not
// finish (a failing server, a refusal, a timeout), except with plain DNS on macOS, and for a refusal or a timeout on Windows, where such a lookup reads as `ERR_NAME_NOT_RESOLVED` too and so
// as no such name (`src/main/route/DESIGN.md` says what is provisional). The test file lists the words of Linux, macOS and Windows. Electron-free over the call it is handed.

/** What a resolved host holds of the answer: the addresses. */
export interface ResolvedAddresses {
  readonly endpoints: ReadonlyArray<{ readonly address: string }>
}

const NO_SUCH_NAME = /\bERR_NAME_NOT_RESOLVED\b/

export async function lookedUpDirect (resolve: () => Promise<ResolvedAddresses>): Promise<string[]> {
  try {
    return (await resolve()).endpoints.map((endpoint) => endpoint.address)
  } catch (error) {
    if (error instanceof Error && NO_SUCH_NAME.test(error.message)) return []
    throw error
  }
}
