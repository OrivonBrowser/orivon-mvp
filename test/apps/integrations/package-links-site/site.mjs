// Two sites: one offers a package whose own page holds links, and one stands for the service those links sign the person in at. The package's page (`gui.html`) is drawn by the declaration
// `viewer` (`package.guiHost`), a node that holds `https.connect` for the service's host and a loopback listener, which its own page answers one line of HTML from, recording each path asked.
// `viewer` provides a code it defines itself, so the module is generated for the host the spec serves the site at, and its hash is worked out from the module's bytes.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))
const AUTH_ROOT = fileURLToPath(new URL('./auth/', import.meta.url))

export const PACKAGE_PAGE = 'gui.html'
export const DRAWING_DECLARATION = 'viewer'
/** The loopback port `viewer` declares and its page listens on. */
export const RETURN_PORT = 24_597

const codeOf = (host) => `PRESENCE_0_1@${host}`

function standardOf (code) {
  return JSON.stringify({
    format: 'orivon-standard/1',
    code,
    kind: 'network-node',
    title: 'Ask whether the viewer is there',
    waitWords: 'the node of the site',
    description: 'A standard of Orivon\'s own tests: it answers nothing a person would ask.',
    groups: { read: { words: 'Ask whether the viewer is there', risk: 2, section: 'read', learns: 'what you asked for', privacy: 'the answer, which every visitor sees' } },
    functions: { ping: { group: 'read', args: [], result: { kind: 'string', maxLength: 16 }, deadlineMs: 5000, effect: 'none' } },
    behaviour: { text: 'ping answers a fixed word.', vectors: [] }
  }, null, 2)
}

const filled = (files, values) => Object.fromEntries(Object.entries(files).map(([path, text]) => [path, Object.entries(values).reduce((out, [key, value]) => out.replaceAll(key, value), text)]))

/**
 * The package's site served at `host`, whose links name the service at `auth` (covered) and at `other` (which no grant covers).
 * @param {{ host: string, auth: string, other: string, id: string }} options
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function packageLinksSiteFiles ({ host, auth, other, id }) {
  const files = filled(siteFiles(ROOT), { __CODE__: codeOf(host), __AUTH__: auth, __OTHER__: other, __PORT__: String(RETURN_PORT) })
  const module = standardOf(codeOf(host))
  const all = { ...files, 'standards/presence-0-1.json': module }
  return {
    ...all,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id,
      name: 'Package links',
      version: '1.0.0',
      entry: 'index.html',
      assets: Object.keys(all).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [
        { type: 'standard', id: 'presence-standard', name: 'Viewer standard', code: codeOf(host), module: 'standards/presence-0-1.json', hash: createHash('sha256').update(module).digest('hex') },
        { type: 'network-node', id: DRAWING_DECLARATION, name: 'Viewer node', codes: [codeOf(host)], entry: 'viewer.html', capabilities: { net: { https: { connect: [`${auth}:443`] }, tcp: { listen: { local: [String(RETURN_PORT)] } } } } }
      ],
      package: { summary: 'A package whose own page opens a sign-in in a tab and hears it return', gui: PACKAGE_PAGE, guiHost: DRAWING_DECLARATION }
    })
  }
}

/** The files of the service's site: one page. */
export const authSiteFiles = () => siteFiles(AUTH_ROOT)
