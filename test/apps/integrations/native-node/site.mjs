// The files of a site whose integration is a network node that runs a program on this computer: it declares the program it may start, with the
// folder the spec put it in, and answers NATIVE_CHAT_0_1@native.eth, a code of an AI model. Read from files/, with the hash of the standard's
// declaration worked out from the bytes.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const NATIVE_CODE = 'NATIVE_CHAT_0_1@native.eth'
export const PROGRAM_FILE = 'orivon-e2e-node'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

// The program is a copy of the runtime the spec runs on, a native file on every system.
const SHOW = 'const fs = require("node:fs"); const [word, file] = process.argv.slice(1); console.log(word); console.log(fs.readFileSync(file, "utf8")); console.log(`${process.env.ORIVON_KEPT ?? ""}|${process.env.ORIVON_DROPPED ?? ""}`)'
// Starts a child that outlives nothing by itself, says its id, and waits.
const TREE = 'const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); console.log(child.pid); setInterval(() => {}, 1000)'

/** The declaration of the program: `dir` is where the spec put it. */
export function nativeCapability (dir) {
  return {
    programs: [{
      name: 'shell',
      title: 'Fixture shell',
      file: PROGRAM_FILE,
      places: [dir],
      commands: {
        echo: ['-e', 'process.stdin.pipe(process.stdout)'],
        show: ['-e', SHOW, '{word}', '{file}'],
        tree: ['-e', TREE]
      },
      slots: { word: 'word', file: 'file' },
      env: ['ORIVON_KEPT']
    }]
  }
}

/**
 * @param {{ dir: string, nodeKind?: string, type?: string, site?: boolean, appId?: string, definer?: string }} options `nodeKind`: the standard says its code is of another kind than a model; `type`: the program is declared
 * by another type than a network node; `site`: the site's own manifest declares the program
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function nativeNodeBundle ({ dir, nodeKind, type, site = false, appId = 'native.example', definer }) {
  // A code can be defined only by the site it names, so a variant served at another name names itself.
  const files = Object.fromEntries(Object.entries(siteFiles(ROOT, { bytes: true })).map(([path, bytes]) => [path, definer === undefined ? bytes : new TextEncoder().encode(new TextDecoder().decode(bytes).replaceAll('@native.eth', `@${definer}`))]))
  const code = definer === undefined ? NATIVE_CODE : NATIVE_CODE.replace('native.eth', definer)
  if (nodeKind !== undefined) {
    const module = JSON.parse(new TextDecoder().decode(files['standards/chat-0-1.json']))
    files['standards/chat-0-1.json'] = new TextEncoder().encode(JSON.stringify({ ...module, nodeKind }))
  }
  const capabilities = { native: nativeCapability(dir) }
  const node = type === undefined
    ? { type: 'network-node', id: 'chat', name: 'Fixture chat', codes: [code], entry: 'node.html', capabilities }
    : { type, id: 'chat', name: 'Fixture chat', url: 'https://native.eth/?q=%s', capabilities }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: 'Native site',
      version: '1.0.0',
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: site ? capabilities : {},
      ...(site
        ? {}
        : {
            standards: [code],
            integrations: [{ type: 'standard', id: 'chat-standard', name: 'Native chat standard', code, module: 'standards/chat-0-1.json', hash: sha256(files['standards/chat-0-1.json']) }, node]
          })
    })
  }
}
