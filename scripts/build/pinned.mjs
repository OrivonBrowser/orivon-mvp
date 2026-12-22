/**
 * What the three fetch steps share (fetch-bundled-extensions.mjs, fetch-local-nodes.mjs, fetch-bare-runtime.mjs): a file is kept only when it
 * is the one its pin names, and `--required` decides whether one that could not be had fails the run. Node built-ins only.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/**
 * Whether `bytes` are the file `pin` names: its sha256, and its size where the pin states one.
 * @param {Uint8Array} bytes
 * @param {{ sha256: string, bytes?: number }} pin
 */
export function isPinned (bytes, pin) {
  return (pin.bytes === undefined || bytes.length === pin.bytes) && sha256(bytes) === pin.sha256
}

/** Whether `path` holds that file. */
export async function holdsPinned (path, pin) {
  return existsSync(path) && isPinned(await readFile(path), pin)
}

/**
 * Puts the bytes `read` resolves to at `target` when they are the pinned file, and throws otherwise. The file appears
 * whole or not at all: it is written beside the target and renamed over it.
 * @param {string} target
 * @param {{ sha256: string, bytes?: number }} pin
 * @param {() => Promise<Uint8Array>} read
 * @param {string} mismatch The error's message when the bytes are another file.
 */
export async function keepPinned (target, pin, read, mismatch) {
  const temp = `${target}.download`
  try {
    const bytes = await read()
    if (!isPinned(bytes, pin)) throw new Error(mismatch)
    await writeFile(temp, bytes)
    await rename(temp, target)
  } finally {
    await rm(temp, { force: true })
  }
}

/** Whether the command line asks for every file: a release does, so it cannot ship without one. */
export const isRequired = (argv = process.argv) => argv.includes('--required')

/** A fetch step's exit code: a failure fails the run only when every file is required. */
export const fetchExitCode = (failures, required) => (required && failures.length > 0 ? 1 : 0)

/**
 * Prints what the fetch step `name` could not get, then what follows from it and the command that tries again.
 * @param {string} name The script's file name without its extension.
 * @param {string[]} failures
 * @param {string} consequence
 */
export function reportFailures (name, failures, consequence) {
  for (const failure of failures) console.error(`[${name}] ${failure}`)
  if (failures.length > 0) console.error(`[${name}] ${consequence}; retry with: node scripts/build/${name}.mjs`)
}
