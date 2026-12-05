// What a component's host document does with the stamps the browser retired (`onForget`): it tells the component's Worker through the component host, and the browser stops owing them only
// when the promise this returns fulfils, which is once the component's export has returned. A failure rejects, so the stamps stay owed and are told again. When the component cannot be told
// all of them (it has no `forgetting` or `clearing` export), one line of counts says so, for the report a person sends; the row of an integration that works shows no note of it. No Electron.
import type { ComponentHost } from '@orivon/shim/worker/integration-component-host.js'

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

/** The line a Delete leaves when the component cannot be told it: it has no `forgetting` export the host can call, so what it kept under `count` stamps stays. */
export const forgetUnsupportedLine = (count: number): string => `[orivon] the component has no forgetting export, so a Delete of ${String(count)} stamps was not told to it and whatever it kept per site stays`

/**
 * The line a Clear leaves when the component has no `clearing` export: of the `handed` stamps its host document was handed since it started, `told` were passed to `forgetting` (all of them when
 * the component has it, none when it has not). The browser cannot name a stamp it lost or trimmed, or one handed before this host started, so the component may still hold data under them.
 */
export const clearUnsupportedLine = (handed: number, told: number): string => {
  if (handed === 0) return '[orivon] the component has no clearing export and this host was handed no stamp since it started, so it was told nothing at a Clear and whatever it kept per site stays'
  if (told === 0) return `[orivon] the component has no clearing and no forgetting export, so a Clear told it nothing of the ${String(handed)} stamps this host was handed since it started and whatever it kept per site stays`
  return `[orivon] the component has no clearing export, so a Clear told it to forget the ${String(told)} stamps this host was handed since it started; what it kept under any other stamp stays`
}

/**
 * `say` writes one line to the document's console, which the browser relays to its log. A stamp is told by batches of 64, one after the other, so a call or an erasure is never in the
 * component at the same time as another.
 */
export function createComponentForgetting (host: Pick<ComponentHost, 'forget' | 'clear'>, say: (line: string) => void): ComponentForgetting {
  /** Insertion order is the order stamps were last handed, the oldest first. */
  const stamps = new Set<string>()

  /**
   * Tells `partitions` in batches and returns how many the component could not be told (it has no `forgetting` export). Every batch is asked before any is waited for, so the host queues them
   * together, in order, and no background instance starts between two of them; the stamps of the batches the component returned from stop being remembered, and a batch that failed rejects.
   */
  const forget = async (partitions: readonly string[]): Promise<number> => {
    const batches: string[][] = []
    for (let at = 0; at < partitions.length; at += BATCH) batches.push(partitions.slice(at, at + BATCH))
    const answers = await Promise.allSettled(batches.map(async (batch) => await host.forget(batch)))
    let unsupported = 0
    let failure: PromiseRejectedResult | undefined
    for (const [at, answer] of answers.entries()) {
      if (answer.status === 'rejected') { failure ??= answer; continue }
      for (const partition of batches[at] as string[]) stamps.delete(partition)
      if (answer.value === 'unsupported') unsupported += (batches[at] as string[]).length
    }
    if (failure !== undefined) throw failure.reason
    return unsupported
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
      if (!cleared) {
        const unsupported = await forget(partitions)
        if (unsupported > 0) say(forgetUnsupportedLine(unsupported))
        return
      }
      // The stamps handed while the component is cleared are not the ones it was told, and stay.
      const before = [...stamps]
      if (await host.clear() === 'unsupported') {
        const unsupported = await forget(before)
        say(clearUnsupportedLine(before.length, before.length - unsupported))
      }
    }
  }
}
