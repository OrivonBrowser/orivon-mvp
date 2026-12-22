// The bounds of a program run for an integration. Provisional: a longer exchange measured with a real program would settle each.

/** The longest line, either way, and the longest text a `file` slot takes, in bytes. A line past it ends the connection. */
export const MAX_LINE_BYTES = 8 * 1024 * 1024
/** The end of the program's error output that is kept, in characters. */
export const ERRORS_KEPT_CHARS = 4096
/** After the polite signal a program has this long before it is made to stop. */
export const KILL_GRACE_MS = 2000
/** How long a registry question may take on Windows. */
export const REGISTRY_TIMEOUT_MS = 15 * 1000
/** How long the program's output is read after it has exited: a process it left behind may hold the pipes. */
export const DRAIN_MS = 1000
