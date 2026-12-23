// The files of a site whose integration is a network node that runs a program on this computer: it declares the program it may start, with the
// folder the spec put it in, and answers LLM_0_1. Read from files/, with the hash of the standard the `own` variant defines worked out from the bytes.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/** The code the `own` variant defines, which only the site at this name may define. */
export const OWN_CODE = 'NATIVE_CHAT_0_1@other.eth'
export const PROGRAM_FILE = 'orivon-e2e-node'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

// The program is a copy of the runtime the spec runs on, a native file on every system.
const SHOW = 'console.log(process.argv[1]); console.log(require("node:fs").readdirSync(process.cwd()).length); console.log(`${process.env.ORIVON_KEPT ?? ""}|${process.env.ORIVON_DROPPED ?? ""}`)'
// Starts a child that outlives nothing by itself, says its id and its own, and waits.
const TREE = 'const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); console.log(child.pid, process.pid); setInterval(() => {}, 1000)'
// The same, when neither minds the polite signal nor the end of its input: the child says so before the ids are said.
const IGNORES = 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);'
const DEAF = `${IGNORES} const child = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(`${IGNORES} console.log(1)`)}], { stdio: ["ignore", "pipe", "ignore"] }); child.stdout.once("data", () => { console.log(child.pid, process.pid) })`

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
        show: ['-e', SHOW, 'one $(two) {word}'],
        tree: ['-e', TREE],
        deaf: ['-e', DEAF]
      },
      env: ['ORIVON_KEPT']
    }]
  }
}

/**
 * @param {{ dir: string, own?: boolean, type?: string, site?: boolean, appId?: string }} options `own`: it provides a code the site defines itself and says is a model's, in place of LLM_0_1; `type`: the
 * program is declared by another type than a network node; `site`: the site's own manifest declares the program
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function nativeNodeBundle ({ dir, own = false, type, site = false, appId = 'native.example' }) {
  const { 'standards/chat-0-1.json': standard, ...pages } = siteFiles(ROOT, { bytes: true })
  const files = own ? { ...pages, 'standards/chat-0-1.json': standard } : pages
  const capabilities = { native: nativeCapability(dir) }
  const node = type === undefined
    ? { type: 'network-node', id: 'chat', name: 'Fixture chat', codes: [own ? OWN_CODE : 'LLM_0_1'], entry: 'node.html', capabilities }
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
      ...(own ? { standards: [OWN_CODE] } : {}),
      ...(site ? {} : { integrations: [...(own ? [{ type: 'standard', id: 'chat-standard', name: 'Native chat standard', code: OWN_CODE, module: 'standards/chat-0-1.json', hash: sha256(standard) }] : []), node] })
    })
  }
}
