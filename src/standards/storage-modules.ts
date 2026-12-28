// The official modules that reach a store of files rather than a chain or a score. What a site writes through one is kept for the site, so a Delete has to find it, and the question for the
// code draws a store's icon. Which modules they are is data (`storage-modules.json`, beside the modules it names, whose hashes it leaves alone), and this is the one function that reads it: a
// module the list does not name keeps nothing. Plain TypeScript.
import storage from './storage-modules.json'

/** The codes of the official modules that reach a store of files, in the file's order. */
export const STORAGE_MODULE_CODES: readonly string[] = storage

const CODES: ReadonlySet<string> = new Set(STORAGE_MODULE_CODES)

/** Whether `moduleCode` is the code of an official module that reaches a store of files: what a site's write through it leaves behind is kept for the site, and Delete has to find it. */
export const isStorageModule = (moduleCode: string): boolean => CODES.has(moduleCode)
