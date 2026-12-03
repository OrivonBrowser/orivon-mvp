// test:changed reads src/protocols/verifier-host/ src/main/verifier/ src/trust/ src/main/web3-score/ src/main/integrations/ src/main/integration-host/ src/main/standards/registry-providers.ts src/integrations/ src/main/browsing/ src/main/permissions/
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))

/** What serves a page and judges it: none of it may know which row is the one the browser ships, so a file that deals with protocol rows may not mention a row being built in at all. */
const SERVING = ['src/protocols/verifier-host', 'src/main/verifier', 'src/trust', 'src/main/web3-score']
/**
 * What draws and keeps the person's choices about every row (Settings, Health, the registry's rules), and what runs, routes and answers for the rows the person
 * installed (the integration host, the router's list of providers): each tells built-in rows from installed ones for many types, so only a line that does it for a protocol is refused.
 */
const SETTINGS = ['src/main/integrations', 'src/main/integration-host']
const SETTINGS_FILES = ['src/main/standards/registry-providers.ts']
/**
 * The files that say what a protocol row is filed under, revoked by, claimed through and capped by: none of them may mention a row being built in at all.
 * They are read as whole files because each is a helper whose lines never say "protocol", so the folder scans above pass over a branch in any of them;
 * `shipped-row-parity.test.ts` runs the two kinds of row through them and compares what comes out.
 */
const TRUST_PATH = ['src/integrations/claimed-schemes.ts', 'src/integrations/revocations.ts', 'src/integrations/protocol-scopes.ts', 'src/main/browsing/site-trust.ts', 'src/main/permissions/site-trust-reader.ts']
/** Where the rows the browser ships are described and seeded: the one place that names them. */
const DESCRIBES_ROWS = (path: string): boolean => path.startsWith('src/main/integrations/builtins/') || path === 'src/main/integrations/seed-builtins.ts'
/** Where the integration host is handed the files the browser carries for the rows it ships: it names them, and still may not branch on a row being built in. */
const WIRES_SHIPPED_FILES = (path: string): boolean => path === 'src/main/integration-host/integration-host-subsystem.ts'

const NAMES_THE_ROW = /builtin:web3|builtin-web3|packages\/web3|\bWEB3_(?:ROW_ID|PRINCIPAL|ORIGIN|DECLARATION\w*)\b|embeddedWeb3|builtinWeb3|web3\.orivon\.invalid/
const SPEAKS_OF_PROTOCOL_ROWS = /PROTOCOL_0_1|PROTOCOL_CODE|protocolProviderOf|'protocol'|claimedSchemes/
const BRANCHES_ON_BUILT_IN = /\bbuiltIn\b/
const NAMES_A_PROTOCOL = /protocol/i

/**
 * The lines of `text` that name the row the browser ships (unless `mayNameIt`), or that mention a row being built in where the file deals with protocol rows (`wholeFile`)
 * or on the line that names a protocol.
 */
export function privilegedLines (text: string, wholeFile = true, mayNameIt = false): readonly string[] {
  const protocols = wholeFile ? SPEAKS_OF_PROTOCOL_ROWS.test(text) : false
  return text.split('\n').filter((line) => (!mayNameIt && NAMES_THE_ROW.test(line)) || (BRANCHES_ON_BUILT_IN.test(line) && (protocols || (!wholeFile && NAMES_A_PROTOCOL.test(line)))))
}

function sourcesUnder (folder: string): string[] {
  const found: string[] = []
  for (const name of readdirSync(join(ROOT, folder))) {
    const path = `${folder}/${name}`
    if (name === 'tests' || name === 'node_modules') continue
    if (statSync(join(ROOT, path)).isDirectory()) found.push(...sourcesUnder(path))
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) found.push(path)
  }
  return found
}

describe('the built-in web3:// integration holds no privilege', () => {
  it('is named by no file on the path a protocol row is filed, revoked, claimed and capped through, and none of them mentions a row being built in', () => {
    const offending = TRUST_PATH.flatMap((path) => readFileSync(join(ROOT, path), 'utf8').split('\n').filter((line) => NAMES_THE_ROW.test(line) || BRANCHES_ON_BUILT_IN.test(line)).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('is named by no file of serving, trust or Settings, and no file that deals with protocol rows branches on a row being built in', () => {
    const serving = SERVING.flatMap(sourcesUnder)
    const settings = [...SETTINGS.flatMap(sourcesUnder), ...SETTINGS_FILES].filter((path) => !DESCRIBES_ROWS(path))
    expect(serving.length).toBeGreaterThan(60)
    expect(settings.length).toBeGreaterThan(60)
    expect(settings).toEqual(expect.arrayContaining(['src/main/integration-host/channel.ts', 'src/main/standards/registry-providers.ts']))
    const offending = [
      ...serving.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8')).map((line) => `${path}: ${line.trim()}`)),
      ...settings.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8'), false, WIRES_SHIPPED_FILES(path)).map((line) => `${path}: ${line.trim()}`))
    ]
    expect(offending).toEqual([])
  })

  it('finds a file that names the row, and one that branches on a row being built in beside protocol rows', () => {
    expect(privilegedLines("const row = 'builtin:web3'")).toHaveLength(1)
    expect(privilegedLines("import { WEB3_PRINCIPAL } from '../../packages/web3/main/host-spec.js'")).toHaveLength(1)
    expect(privilegedLines("if (row.type === 'protocol' && row.builtIn) return true")).toHaveLength(1)
    expect(privilegedLines('const answer = PROTOCOL_CODE\nif (entry.builtIn) skip()')).toEqual(['if (entry.builtIn) skip()'])
    expect(privilegedLines('if (entry.builtIn) skip() // no protocol rows here')).toEqual([])
    expect(privilegedLines("const hide = entry.builtIn && entry.type === 'protocol'", false)).toHaveLength(1)
    expect(privilegedLines("if (entry.builtIn) hide()\nconst kind = 'protocol'", false)).toEqual([])
  })

  it('lets the one file that hands the integration host the browser\'s own files name the row, and refuses it a branch on a row being built in', () => {
    const wiring = "const spec = builtinWeb3Spec(integrations, principal)\nif (entry.type === 'protocol' && entry.builtIn) skip()"
    expect(privilegedLines(wiring, false, true)).toEqual(["if (entry.type === 'protocol' && entry.builtIn) skip()"])
    expect(privilegedLines(wiring, false)).toHaveLength(2)
    expect(WIRES_SHIPPED_FILES('src/main/integration-host/channel.ts')).toBe(false)
  })

  it('leaves the rows of the other types their own built-in rules', () => {
    expect(privilegedLines('const rows = entries.filter((entry) => !entry.builtIn)')).toEqual([])
  })

  it('is described, with the rest of the shipped rows, in the one folder that describes them', () => {
    const described = readFileSync(join(ROOT, 'src/main/integrations/builtins/protocols.ts'), 'utf8')
    expect(NAMES_THE_ROW.test(described)).toBe(true)
    expect(relative(ROOT, join(ROOT, 'src/main/integrations/builtins/protocols.ts'))).toBe('src/main/integrations/builtins/protocols.ts')
  })
})
