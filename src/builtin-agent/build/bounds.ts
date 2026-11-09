// What a build of a site may take and may make. Every number is provisional until use shows what a site needs.

/** Milliseconds from a build's request to its answer, the worker's start included. A build over it is stopped and its worker ended. */
export const MAX_BUILD_MS = 30_000
/** UTF-8 bytes in all the files a build writes to `dist/`. */
export const MAX_BUILD_OUTPUT_BYTES = 1024 * 1024
/** Files a build writes to `dist/`. */
export const MAX_BUILD_OUTPUT_FILES = 40
/** Problems a build names in its answer, and the characters kept of each. */
export const MAX_BUILD_PROBLEMS = 5
export const MAX_PROBLEM_CHARS = 400

/** The name of the folder a build writes into, inside the site's folder. */
export const OUTPUT_FOLDER = 'dist'
/** The file in a site's folder that says how it is built. */
export const SITE_FILE = 'site.json'
