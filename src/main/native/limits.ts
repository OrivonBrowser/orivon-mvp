// The bounds of a program run for an integration. Provisional: a longer exchange measured with a real program would settle each.

/** Programs one host may run at once. Seven are known to be needed: a model's page that holds four conversations, each a program, and asks three more questions of it when it opens. */
export const MAX_RUNNING = 8
/** The longest line, either way, in bytes. A line past it ends the connection. */
export const MAX_LINE_BYTES = 8 * 1024 * 1024
/** The end of the program's error output that is kept, in characters. */
export const ERRORS_KEPT_CHARS = 4096
/** After the polite signal a program has this long before it is made to stop. */
export const KILL_GRACE_MS = 2000
/** The same when the browser quits: well inside the time a quit waits in all, so a program that ignores the polite signal is made to stop while there is still a browser to do it. */
export const QUIT_GRACE_MS = 300
/** How long a registry question may take on Windows. */
export const REGISTRY_TIMEOUT_MS = 15 * 1000
/** How long the program's output is read after it has exited: a process it left behind may hold the pipes. */
export const DRAIN_MS = 1000
