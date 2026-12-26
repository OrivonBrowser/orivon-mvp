// What the agent's workspace may hold, and how long a path may be. Every number is provisional until use shows what a task builds.

/** Files held at once. */
export const MAX_WORKSPACE_FILES = 100
/** UTF-8 bytes held at once, over every file. */
export const MAX_WORKSPACE_BYTES = 2 * 1024 * 1024
/** UTF-8 bytes of one file. */
export const MAX_FILE_BYTES = 128 * 1024

/** Characters in a whole path, and in one segment of it. */
export const MAX_PATH_CHARS = 120
export const MAX_SEGMENT_CHARS = 64
/** Segments in a path, the file's name included. */
export const MAX_PATH_DEPTH = 6

/** Checkpoints kept; the oldest go first. */
export const MAX_CHECKPOINTS = 20
/** Bytes that only checkpoints hold (versions no file has now); the oldest checkpoints go first until they fit. */
export const MAX_HISTORY_BYTES = 6 * 1024 * 1024
/** Paths a checkpoint's summary names in each of added, changed and removed. */
export const MAX_SUMMARY_PATHS = 6
/** Characters of the words that name the task a checkpoint was taken for. */
export const MAX_NOTE_CHARS = 60

/** Bytes of a file one `read_file` shows (under the bytes of a tool result the model is shown, `untrusted.ts`): most of a source file in one read. */
export const MAX_READ_BYTES = 24_000
/** Lines one `read_file` may ask for. */
export const MAX_READ_LINES = 1000
export const DEFAULT_READ_LINES = 500
/** Paths one `list_files` names. */
export const MAX_LISTED_FILES = 100

/** Matches one `search_files` names, characters kept of each, and the longest pattern. */
export const MAX_SEARCH_RESULTS = 30
export const MAX_HIT_CHARS = 100
export const MAX_PATTERN_CHARS = 120
/** Of each line, only this many characters are searched; of all the files, only this many characters, and for this long. */
export const MAX_SEARCH_LINE_CHARS = 300
export const MAX_SEARCH_CHARS = 1024 * 1024
export const MAX_SEARCH_MS = 1500
/** A pattern may repeat (`*`, `+`, `?`, `{n,m}`) this often, and without an upper bound (`*`, `+`, `{n,}`) this often. */
export const MAX_PATTERN_REPEATS = 6
export const MAX_PATTERN_OPEN_REPEATS = 2
/** The most a `{n,m}` repeat may count. */
export const MAX_REPEAT_COUNT = 100
/**
 * The ways the counted repeats and the choices of a pattern may be taken, multiplied together: each way is tried again from every place on a line.
 * With as many unbounded repeats as a pattern may have, those already try a line in very many ways, so far fewer are left to the others.
 */
export const MAX_PATTERN_SPREAD = 1000
export const MAX_PATTERN_SPREAD_OPEN = 32

/** The most characters of arguments a model's tool call carries to the agent (`LLM_0_1`): a longer call is dropped before it arrives. */
export const MAX_CALL_ARGUMENT_CHARS = 65_000
