// The Claude Code package as a test adds it: the files the build writes for its packet, served as a site of their own, with a manifest whose program is a copy of node and whose commands run the package's
// fixture program (`../tests/fixture.mjs`) before the real flags. HOME is an empty folder and the search path is the system's own, so the person's own Claude Code is never found and never run.
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { CLAUDE_CODE_DECLARATION_ID, PROGRAM } from '../integration/declaration.js'
import { CLAUDE_CODE_PACKET } from '../main/index.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const FIXTURE = fileURLToPath(new URL('../tests/fixture.mjs', import.meta.url))
const PROGRAM_FILE = 'claude-fixture'

export const CLAUDE_SITE = 'claude-fixture.eth'
export const CLAUDE_ORIGIN = `https://${CLAUDE_SITE}`
export const CLAUDE_ROW_ID = `${CLAUDE_ORIGIN}#${CLAUDE_CODE_DECLARATION_ID}`
export const CLAUDE_PRINCIPAL = integrationPrincipal(CLAUDE_ORIGIN, CLAUDE_CODE_DECLARATION_ID) ?? ''

export interface ClaudeFixture {
  /** The environment of the launch. */
  readonly env: Record<string, string>
  /** The files of the site, by path. */
  readonly site: () => Promise<Record<string, Uint8Array | string>>
  /** Rewrites what the program is, from its next start. */
  be: (config: Record<string, unknown>) => void
  /** What each session recorded of its start. */
  starts: () => Array<{ pid: number, args: string[], envNames: string[] }>
  turns: () => Array<{ text: string, command: boolean }>
  forget: () => void
  dispose: () => void
}

export function claudeFixture (): ClaudeFixture {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-claude-package-e2e-'))
  const home = join(dir, 'home')
  mkdirSync(home)
  const program = join(dir, PROGRAM_FILE)
  copyFileSync(process.execPath, program)
  chmodSync(program, 0o700)
  const config = join(dir, 'config.json')
  const record = join(dir, 'starts.jsonl')
  const turns = join(dir, 'turns.jsonl')
  const be = (next: Record<string, unknown>): void => { writeFileSync(config, JSON.stringify({ record, turns, ...next })) }
  const forget = (): void => { writeFileSync(record, ''); writeFileSync(turns, '') }
  const lines = <T>(path: string): T[] => readFileSync(path, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as T)
  be({})
  forget()

  return {
    env: { HOME: home, PATH: '/usr/bin:/bin' },
    async site () {
      const built = (await builtPackets(ROOT, { packets: [CLAUDE_CODE_PACKET], sites: [] }))[0]
      if (built === undefined) throw new Error('the Claude Code packet was not built')
      const files: Record<string, Uint8Array | string> = Object.fromEntries([...built.files].map(([path, bytes]) => [path.slice(1), bytes]))
      const manifest = JSON.parse(new TextDecoder().decode(built.files.get(MANIFEST_PATH))) as { id: string, integrations: Array<{ capabilities: { native: { programs: unknown[] } } }> }
      // A name under `orivon.` is held by the origin the build adds it from, so the served copy has one of its own.
      manifest.id = 'example.claude-code'
      manifest.integrations[0]!.capabilities.native.programs = [{
        ...PROGRAM,
        file: PROGRAM_FILE,
        places: [dir],
        commands: Object.fromEntries(Object.entries(PROGRAM.commands).map(([name, args]) => [name, [FIXTURE, '--fixture-config', config, ...args]])),
        refuseWhile: []
      }]
      files[MANIFEST_PATH.slice(1)] = JSON.stringify(manifest)
      return files
    },
    be,
    starts: () => lines<{ pid: number, args: string[], envNames: string[] }>(record).filter((line) => line.args !== undefined),
    turns: () => lines(turns),
    forget,
    dispose: () => { rmSync(dir, { recursive: true, force: true }) }
  }
}
