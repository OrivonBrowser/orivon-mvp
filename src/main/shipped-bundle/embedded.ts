// What a build leaves in the browser's own code, read back where it is needed. The main build replaces one name in a carrying file with JSON text
// (`scripts/build/bundles/embed-bundle-plugin.ts`) and only that file can spell the name, so each carrying file hands over a function that reads it. A run that never went
// through that build has no such name: the read fails, and the payload is absent in the way the caller says.
import type { EmbeddedBundle } from './assemble.js'

/** The payload `read` returns as JSON text, checked by `check`; `absent()` when `read` or the parse fails, which it may answer or throw. */
export function embeddedPayload<T> (read: () => string, check: (parsed: unknown) => T, absent: () => T): () => T {
  return () => {
    try {
      return check(JSON.parse(read()))
    } catch {
      return absent()
    }
  }
}

/** What a build left of one shipped integration. */
export interface EmbeddedBundleReader {
  /** The bundle this build carries; throws `missing` when the build did not embed one. */
  readonly bundle: () => EmbeddedBundle
  /** The hash this build pinned the bundle under, or undefined when it embedded none: the row is then described with nothing to be judged by. */
  readonly hash: () => string | undefined
}

/** The reader of the bundle `read` returns as JSON text. */
export function embeddedBundleReader (read: () => string, missing: string): EmbeddedBundleReader {
  const bundle = embeddedPayload(read, (parsed) => parsed as EmbeddedBundle, () => { throw new Error(missing) })
  return {
    bundle,
    hash: () => {
      try {
        return bundle().bundleHash
      } catch {
        return undefined
      }
    }
  }
}
