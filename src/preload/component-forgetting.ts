// What a component's host document does with the stamps the browser retired (`onForget`): it tells the component's Worker through the component host, and the browser stops owing them only
// when the promise this returns fulfils, which is once the component's export has returned. A failure rejects, so the stamps stay owed and are told again. No Electron.
import type { ComponentHost } from '@orivon/shim/worker/integration-component-host.js'

/** The matter a component's row reports when a Clear could not be heard as one: the component has no `clearing` export, so it was told the stamps it was handed instead. */
export const CLEAR_UNSUPPORTED_ID = 'clear-unsupported'

/** What the row says then: one line of at most the 80 characters a person is shown. */
export const CLEAR_UNSUPPORTED_WORDS = 'This integration cannot clear its own data; Orivon told it to forget each site\'s'

/** The most stamps remembered as handed to the component: the oldest is let go of past it, and one let go of is not told to a component with no `clearing` export. */
export const MAX_HANDED_STAMPS = 4096

/** The most stamps one `forgetting.forget` takes (`resources/wit/orivon-integration.wit`). */
const BATCH = 64

export interface ComponentForgetting {
  /** Notes the stamp a call's context carries, so a component with no `clearing` export can be told it at a Clear. Never throws. */
  readonly handed: (context: unknown) => void
  /** The handler the page registers with `onForget`. */
  readonly hear: (partitions: readonly string[], cleared: boolean) => Promise<void>
}

/**
 * `condition` is the host's report of how the integration stands (`HostBridge.condition`). A stamp is told by batches of 64, one after the other, so a call or an erasure is never in the
 * component at the same time as another.
 */
export function createComponentForgetting (host: Pick<ComponentHost, 'forget' | 'clear'>, condition: (id: string, words?: string) => void): ComponentForgetting {
  /** Insertion order is the order stamps were last handed, the oldest first. */
  const stamps = new Set<string>()
  let noted = false

  const forget = async (partitions: readonly string[]): Promise<void> => {
    for (let at = 0; at < partitions.length; at += BATCH) await host.forget(partitions.slice(at, at + BATCH))
    for (const partition of partitions) stamps.delete(partition)
  }

  return {
    handed: (context) => {
      const partition = typeof context === 'object' && context !== null ? (context as { readonly partition?: unknown }).partition : undefined
      if (typeof partition !== 'string' || partition.length === 0) return
      stamps.delete(partition)
      stamps.add(partition)
      while (stamps.size > MAX_HANDED_STAMPS) stamps.delete(stamps.values().next().value as string)
    },
    hear: async (partitions, cleared) => {
      if (!cleared) { await forget(partitions); return }
      // The stamps handed while the component is cleared are not the ones it was told, and stay.
      const before = [...stamps]
      if (await host.clear() === 'unsupported') {
        await forget(before)
        noted = true
        condition(CLEAR_UNSUPPORTED_ID, CLEAR_UNSUPPORTED_WORDS)
      } else {
        for (const stamp of before) stamps.delete(stamp)
        if (noted) { noted = false; condition(CLEAR_UNSUPPORTED_ID) }
      }
    }
  }
}
