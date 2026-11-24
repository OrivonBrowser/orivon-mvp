// The files of a site that defines a standard code of its own, `QUOTE_0_1@<its host>`, and brings the node that answers it. The page's
// script (files/app.js) asks for the code when a spec posts it a message. The module and the node are generated for the host the spec
// serves the site at, because a code may be defined only by the site whose host it names; the hash the declaration states is worked out
// from the module's bytes, so it cannot drift. A spec may make the node's page call `provide` late and the function's deadline short, to
// ask a node whose host is still starting.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))
const MODULE_PATH = 'standards/quote-0-1.json'

/** The code the site at `host` defines. */
export const ownCodeOf = (host) => `QUOTE_0_1@${host}`

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

function moduleOf (host, deadlineMs) {
  return JSON.stringify({
    format: 'orivon-standard/1',
    code: ownCodeOf(host),
    kind: 'network-node',
    title: 'Name prices',
    waitWords: 'the node of the site',
    description: 'The price of a name at the site that defines this standard. A fixture of Orivon\'s own tests: it answers nothing a person would ask.',
    groups: {
      read: { words: 'See the price of a name', risk: 2, section: 'read', learns: 'which name you asked the price of', privacy: 'the price, which every visitor sees' }
    },
    functions: {
      price: {
        group: 'read',
        args: [{ name: 'name', type: { kind: 'string', maxLength: 64 } }],
        result: { kind: 'object', fields: { usd: { kind: 'string', maxLength: 16 }, at: { kind: 'integer', min: 0, max: 9007199254740991 } } },
        deadlineMs,
        effect: 'none'
      }
    },
    behaviour: { text: 'price answers the figure the node holds for the name, in US dollars, with the time it was asked.', vectors: [] }
  }, null, 2)
}

/** The path (no leading slash) to bytes of every file of the site served at `host`. */
function filesOf (host, { provideDelayMs = 0, deadlineMs = 5000 } = {}) {
  const files = Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
  return { ...files, 'node.js': files['node.js'].replace('__CODE__', ownCodeOf(host)).replace('__DELAY__', String(provideDelayMs)), [MODULE_PATH]: moduleOf(host, deadlineMs) }
}

/**
 * The declarations of the site: the standard it defines and the node that answers it, which runs on the fly for the site alone when
 * `onTheFly` is set.
 * @param {string} host
 * @param {{ onTheFly?: boolean, provideDelayMs?: number, deadlineMs?: number }} [options]
 * @returns {object[]}
 */
export function ownCodeIntegrations (host, { onTheFly = false, provideDelayMs = 0, deadlineMs = 5000 } = {}) {
  const files = filesOf(host, { provideDelayMs, deadlineMs })
  return [
    { type: 'standard', id: 'quote-standard', name: 'Name prices standard', code: ownCodeOf(host), module: MODULE_PATH, hash: sha256(files[MODULE_PATH]) },
    { type: 'network-node', id: 'quote', name: 'Quote node', codes: [ownCodeOf(host)], entry: 'node.html', ...(onTheFly ? { onTheFly: true } : {}) }
  ]
}

/**
 * The site served at `host` as a bundle: every file and the manifest that declares the integrations.
 * @param {string} host
 * @param {{ id?: string, version?: string, onTheFly?: boolean, provideDelayMs?: number, deadlineMs?: number }} [options] `provideDelayMs`: how long the node's page waits, once it loads, before it calls `provide`; `deadlineMs`: the deadline the standard sets for `price`
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function ownCodeSiteFiles (host, { id = `${host}.example`, version = '1.0.0', onTheFly = false, provideDelayMs = 0, deadlineMs = 5000 } = {}) {
  const files = filesOf(host, { provideDelayMs, deadlineMs })
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id,
      name: 'Own code site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: ownCodeIntegrations(host, { onTheFly, provideDelayMs, deadlineMs })
    })
  }
}
