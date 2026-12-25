import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// Runs scripts/release/install-macos.sh against stand-ins for the macOS tools, over a made-up package. Windows has no bash.
const SCRIPT = join(process.cwd(), 'scripts', 'release', 'install-macos.sh')

const TOOLS: Record<string, string> = {
  uname: 'echo Darwin',
  sysctl: 'echo 1',
  pgrep: 'exit 1',
  ditto: 'cp -R "$1" "$2"',
  codesign: 'for last; do :; done; test ! -e "$last/damaged"',
  hdiutil: '[ "$1" = attach ] || exit 0\nwhile [ $# -gt 1 ]; do if [ "$1" = -mountpoint ]; then cp -R "$PACKAGE" "$2/Orivon.app"; fi; shift; done'
}

let root: string
let dest: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orivon-install-macos-'))
  dest = join(root, 'Applications')
  mkdirSync(join(dest, 'Orivon.app'), { recursive: true })
  writeFileSync(join(dest, 'Orivon.app', 'version'), 'old')
  mkdirSync(join(root, 'tools'))
  for (const [name, body] of Object.entries(TOOLS)) {
    writeFileSync(join(root, 'tools', name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(root, 'tools', name), 0o755)
  }
  writeFileSync(join(root, 'Orivon.dmg'), 'dmg')
})

afterEach(() => { rmSync(root, { recursive: true, force: true }) })

function install (damaged: boolean): { status: number | null, out: string } {
  const pack = join(root, 'package')
  mkdirSync(pack)
  writeFileSync(join(pack, 'version'), 'new')
  if (damaged) writeFileSync(join(pack, 'damaged'), '')
  const run = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: { PATH: `${join(root, 'tools')}:${process.env['PATH'] ?? ''}`, HOME: root, ORIVON_DMG: join(root, 'Orivon.dmg'), ORIVON_INSTALL_DIR: dest, ORIVON_NO_OPEN: '1', PACKAGE: pack }
  })
  return { status: run.status, out: `${run.stdout}${run.stderr}` }
}

const installed = (): string => readFileSync(join(dest, 'Orivon.app', 'version'), 'utf8')

describe.skipIf(process.platform === 'win32')('install-macos.sh', () => {
  it('puts the new app in place of the old one and leaves nothing beside it', () => {
    const { status, out } = install(false)
    expect(status, out).toBe(0)
    expect(installed()).toBe('new')
    expect(readdirSync(dest)).toEqual(['Orivon.app'])
  })

  it('keeps the working app when the new one fails its signature check', () => {
    const { status, out } = install(true)
    expect(status, out).not.toBe(0)
    expect(installed()).toBe('old')
    expect(existsSync(join(dest, 'Orivon.app', 'damaged'))).toBe(false)
    expect(readdirSync(dest)).toEqual(['Orivon.app'])
  })
})
