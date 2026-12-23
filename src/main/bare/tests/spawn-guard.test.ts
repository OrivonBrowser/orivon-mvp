import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// test:changed reads src/main/

/**
 * The files of `sources` (path to text) that bring in `child_process` for use: an `import` or `require` of it, with comments
 * and type-only imports left out, since a type starts nothing.
 */
export function filesThatStartPrograms (sources: Readonly<Record<string, string>>): string[] {
  const code = (text: string): string => text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/^\s*import\s+type\b[^\n]*$/gm, '')
  const reach = /(?:\bfrom\s+|\brequire\s*\(\s*|\bimport\s*\(\s*)['"](?:node:)?child_process['"]/
  return Object.entries(sources).filter(([, text]) => reach.test(code(text))).map(([path]) => path).sort()
}

/** Everything in src/main/ that may start a program, and why. The Bare worker's own file is the only one that starts an app's code. */
const MAY_START_PROGRAMS = [
  'bare/bare-process.ts', // the Bare worker's process, the one that runs an app's code
  'launch/peer-spawn.ts', // a second Orivon of the same install
  'launch/private-session.ts', // a private window's own Orivon
  'native/process-kill.ts', // the system's tool that ends a declared program and its children
  'native/refuse-while.ts', // the system's tool that reads whether a managed policy refuses a declared program
  'native/start-program.ts', // a program an integration declared and the person allowed, found and judged first
  'network/default-gateway.ts', // the system's tool that prints the routing table
  'os/default-browser-runner.ts', // the system's tool that sets the default browser
  'os/linux-link-handler.ts', // the system's tool that names the program a link scheme opens
  'route/proxy-mirror/run-readers.ts', // the system's tools that read its proxy settings
]

describe('the guard that finds a program started from src/main', () => {
  it('passes a file that mentions the module only in a comment, a type import or a word', () => {
    expect(filesThatStartPrograms({
      'a.ts': "// import { spawn } from 'node:child_process'\n/* require('child_process') */\nconst name = 'spawn'\n",
      'b.ts': "import type { ChildProcess } from 'node:child_process'\nexport type Child = ChildProcess\n"
    })).toEqual([])
  })

  it.each([
    "import { spawn } from 'node:child_process'",
    'import { execFile } from "child_process"',
    "import * as cp from 'node:child_process'",
    "const { fork } = require('node:child_process')",
    "const cp = await import('child_process')"
  ])('fails %s', (line) => {
    expect(filesThatStartPrograms({ 'worker.ts': `${line}\n` })).toEqual(['worker.ts'])
  })
})

describe('the programs started from src/main', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const sources = Object.fromEntries(readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => path.endsWith('.ts') && !path.endsWith('.test.ts') && !path.split('/').includes('tests'))
    .map((path) => [path, readFileSync(join(root, path), 'utf8')]))

  it('are started only from the files listed, and an app\'s code only from the Bare worker\'s own', () => {
    expect(filesThatStartPrograms(sources)).toEqual(MAY_START_PROGRAMS)
  })
})
