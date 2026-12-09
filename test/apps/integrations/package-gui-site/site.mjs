// The files of a site that offers one package. The package's own page (`gui.html`) is drawn by the declaration `viewer` (`package.guiHost`), which uses the quote code that the node
// `quote` answers and provides the other code, which it does not use: the page may call the one and not the other. Both codes are defined by the site, so the module of each is generated
// for the host the spec serves the site at (a code may be defined only by the site it names), and the hash each declaration states is worked out from the module's bytes.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/** The code the package's page may call, and the code its drawing declaration provides and does not use. */
export const quoteCodeOf = (host) => `QUOTE_0_1@${host}`
export const otherCodeOf = (host) => `OTHER_0_1@${host}`

/** The package's own page, and the declaration that draws it. */
export const PACKAGE_PAGE = 'gui.html'
export const DRAWING_DECLARATION = 'viewer'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

function standardOf (code, title, fn, args, result) {
  return JSON.stringify({
    format: 'orivon-standard/1',
    code,
    kind: 'network-node',
    title,
    waitWords: 'the node of the site',
    description: 'A standard of Orivon\'s own tests: it answers nothing a person would ask.',
    groups: { read: { words: title, risk: 2, section: 'read', learns: 'what you asked for', privacy: 'the answer, which every visitor sees' } },
    functions: { [fn]: { group: 'read', args, result, deadlineMs: 5000, effect: 'none' } },
    behaviour: { text: `${fn} answers a fixed figure.`, vectors: [] }
  }, null, 2)
}

/** The path (no leading slash) to the text of every file of the site served at `host`. */
function filesOf (host) {
  const files = siteFiles(ROOT)
  const code = (text) => text.replaceAll('__QUOTE__', quoteCodeOf(host)).replaceAll('__OTHER__', otherCodeOf(host))
  return {
    ...Object.fromEntries(Object.entries(files).map(([path, text]) => [path, code(text)])),
    'standards/quote-0-1.json': standardOf(quoteCodeOf(host), 'See the price of an item', 'price', [{ name: 'name', type: { kind: 'string', maxLength: 64 } }], { kind: 'object', fields: { usd: { kind: 'string', maxLength: 16 }, at: { kind: 'integer', min: 0, max: 9007199254740991 } } }),
    'standards/other-0-1.json': standardOf(otherCodeOf(host), 'Ask whether the viewer is there', 'ping', [], { kind: 'string', maxLength: 16 })
  }
}

/**
 * The site served at `host` as a bundle: every file and the manifest that declares the two standards, the two nodes and the package.
 * @param {string} host
 * @param {{ id?: string, version?: string }} [options] `id`: the package's name, a reverse-DNS name
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function packageCallsSiteFiles (host, { id = 'com.example.pkgcalls', version = '1.0.0' } = {}) {
  const files = filesOf(host)
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id,
      name: 'Package calls',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [
        { type: 'standard', id: 'quote-standard', name: 'Item prices standard', code: quoteCodeOf(host), module: 'standards/quote-0-1.json', hash: sha256(files['standards/quote-0-1.json']) },
        { type: 'standard', id: 'other-standard', name: 'Viewer standard', code: otherCodeOf(host), module: 'standards/other-0-1.json', hash: sha256(files['standards/other-0-1.json']) },
        { type: 'network-node', id: 'quote', name: 'Quote node', codes: [quoteCodeOf(host)], entry: 'quote.html' },
        { type: 'network-node', id: DRAWING_DECLARATION, name: 'Viewer node', codes: [otherCodeOf(host)], entry: 'viewer.html', uses: [{ code: quoteCodeOf(host), why: 'It shows the price of an item on the package page.' }] }
      ],
      package: { summary: 'A package whose own page calls the codes of the declaration that draws it', gui: PACKAGE_PAGE, guiHost: DRAWING_DECLARATION }
    })
  }
}
