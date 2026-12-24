// Transcribed from docs/architecture/capability-api.md's "Manifest" section.
//
// resources.ts - How much of this computer an app says it needs

/**
 * How many files, programs, threads and bytes of shared memory the app needs.
 * None of the four has a fixed ceiling: each takes any positive whole number.
 * Up to its safe value (`LIMITS.undeclaredResources`) an app uses a resource
 * and nobody is told; above it the manifest says the number and the person is
 * asked, as a warning.
 *
 * A declared number is what the site MAY use, not what the computer can hold: the
 * engine and the memory set the real end, and the Node shim refuses a new thread
 * before the tab dies. The system's own limit ends `openFiles` the same way.
 *
 * A grant's `patterns` for `resources` are the members ABOVE their safe value
 * only, each as `<member>:<number>` in this interface's order, such as
 * `["openFiles:200000", "threads:1000"]`. A manifest whose numbers are all at
 * or below the safe values asks for nothing: no grant, no row, no question. A
 * larger number in an update is a wider grant and is asked again; a smaller
 * one is not.
 *
 * WHAT THE BROWSER COUNTS. `openFiles` is enforced: an app holds that many
 * open `FileHandle`s and picked folders, within what the system gives the
 * browser (see `OrivonFs.open`). `programs`, `threads` and
 * `sharedMemoryBytes` are started by the page's own code, and any website may
 * start workers without asking, so the browser does NOT count them. The grant
 * is what the Node shim reads through `orivon.app.grants()` before it lets a
 * program it runs go above the safe value. The row tells the person what the
 * app says it needs; it is not a wall around the page.
 *
 * A browser that has this capability carries
 * `orivon.app.undeclaredResources`. One that does not refuses a manifest that
 * declares `resources`.
 */
export interface ResourcesCapability {
  /** Files open at once, for the whole site. */
  readonly openFiles?: number
  /** Programs running at once, for one WebAssembly program a page starts and everything it starts in turn. */
  readonly programs?: number
  /** Threads at once, for that same family of programs. */
  readonly threads?: number
  /** Bytes of shared memory at once, for that same family of programs. */
  readonly sharedMemoryBytes?: number
}
