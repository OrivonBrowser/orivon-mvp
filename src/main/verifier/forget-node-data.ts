// Forgetting what the node and the verifier host kept about the sites visited: the IPFS node's store, and the partition salt every key of what the host held in memory was made with. A decision
// file: no Electron, so a test drives it over fakes.

/** How long forgetting waits for the host's process to exit, which takes what it held in memory about the sites visited with it. */
export const HOST_EXIT_WAIT_MS = 10_000

export interface ForgetDeps {
  /** Called first, before anything is deleted or the salt is replaced: writes down that the clear is owed to every integration host, so a quit before `cleared` still finishes it at the next start. */
  readonly clearing?: () => void
  /** Stops the IPFS node and deletes its store. */
  readonly forgetIpfsNode: () => Promise<void>
  /** Replaces the partition salt. */
  readonly replaceSalt: () => void
  /**
   * Told in the same turn as the salt's replacement, when it was replaced and before anything is awaited: every stamp named until now was made with the old salt, and a call named from here on is handed one the clear does not
   * retire, however long the host takes to exit. Not told when the salt could not be replaced, since every stamp is then still the one a site is named with.
   */
  readonly saltReplaced?: () => void
  /** Puts the verifier host to sleep, so its process exits; it holds the old salt from its start, and its next start is given the new one. */
  readonly sleepHost: () => void
  /** Resolves once a process told to leave has exited. */
  readonly hostGone: () => Promise<void>
  /** Told once the forget is over, whether or not a step failed: whatever was announced from the node's store is gone with it, or may be. */
  readonly cleared?: () => void
}

/**
 * The salt is replaced, so nothing kept can be asked for again; then the host exits, and with it what it held in memory under the old salt. An exit that does not come in `HOST_EXIT_WAIT_MS`
 * is not waited for any longer. A step that fails does not stop the others, `cleared` included: the end always arrives, and the first failure is thrown after it.
 */
export async function forgetNodeData (deps: ForgetDeps): Promise<void> {
  let failure: unknown
  const attempt = (step: () => void): void => {
    try {
      step()
    } catch (error) {
      failure ??= error
    }
  }
  attempt(() => { deps.clearing?.() })
  try {
    await deps.forgetIpfsNode()
  } catch (error) {
    failure ??= error
  }
  try {
    deps.replaceSalt()
    deps.saltReplaced?.()
  } catch (error) {
    failure ??= error
  }
  attempt(() => { deps.sleepHost() })
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, HOST_EXIT_WAIT_MS) })
  try {
    await Promise.race([deps.hostGone(), limit])
  } catch (error) {
    failure ??= error
  } finally {
    clearTimeout(timer)
  }
  attempt(() => { deps.cleared?.() })
  if (failure !== undefined) throw failure
}
