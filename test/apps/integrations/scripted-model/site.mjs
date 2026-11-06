// The files of a site whose integrations answer and ask LLM_0_1: two copies of a page that answers it from a script (`a` and `b`, which a spec
// orders to see the router fall back from one to the other) and a page, `asker`, that declares the code in its `uses` and reads a streamed
// answer on its own behalf. The site defines one standard, ASK_0_1@scripted-model.eth, which the asker answers. Read from files/, with the hashes
// the declarations state worked out from the bytes, so they cannot drift.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const MODEL_SITE = 'scripted-model.eth'
export const MODEL_CODE = 'LLM_0_1'
export const ASK_CODE = 'ASK_0_1@scripted-model.eth'
/** The two models every copy of the page lists, in the order it lists them. */
export const SCRIPTED_MODELS = Object.freeze(['scripted-small', 'scripted-large'])
/** The scripts a request names by ending on `script:<name>`. */
export const SCRIPT_NAMES = Object.freeze(['plain', 'tool', 'length', 'refused', 'usage', 'slow', 'hang', 'fail-before', 'fail-after'])

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes */
export function scriptedModelFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), new Uint8Array(readFileSync(path))]))
}

/** The source of the page that holds the script engine, for a test that runs it with no browser. */
export function scriptedModelSource () {
  return readFileSync(join(ROOT, 'model.js'), 'utf8')
}

/**
 * The declarations of the site: the standard it defines, the two copies of the scripted model and the page that asks.
 * @returns {object[]}
 */
export function scriptedModelIntegrations () {
  const files = scriptedModelFiles()
  return [
    { type: 'standard', id: 'ask-standard', name: 'Ask a model standard', code: ASK_CODE, module: 'standards/ask-0-1.json', hash: sha256(files['standards/ask-0-1.json']) },
    { type: 'network-node', id: 'a', name: 'Scripted model A', codes: [MODEL_CODE], entry: 'a.html' },
    { type: 'network-node', id: 'b', name: 'Scripted model B', codes: [MODEL_CODE], entry: 'b.html' },
    { type: 'network-node', id: 'asker', name: 'Asker', codes: [ASK_CODE], entry: 'ask.html', uses: [{ code: MODEL_CODE, why: 'It asks the person\'s model one question and reports the answer.' }] }
  ]
}

/**
 * The site as a bundle: every file under files/ and the manifest that declares the integrations.
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function scriptedModelBundle ({ version = '1.0.0' } = {}) {
  const files = scriptedModelFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'scripted-model.example',
      name: 'Scripted models',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      standards: [ASK_CODE],
      integrations: scriptedModelIntegrations()
    })
  }
}
