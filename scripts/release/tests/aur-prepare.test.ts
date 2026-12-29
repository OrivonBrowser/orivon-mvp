import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// Runs packaging/aur/prepare.sh with stand-ins for Arch's tools. Windows has no bash.
const SCRIPT = join(process.cwd(), 'packaging', 'aur', 'prepare.sh')
const TOOLS: Record<string, string> = {
  vercmp: 'echo 0',
  id: 'exit 0',
  chown: 'exit 0',
  su: 'sh -c "$3"',
  makepkg: '[ "$1" != --printsrcinfo ] || echo pkgbase = orivon-bin'
}

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orivon-aur-'))
  mkdirSync(join(root, 'tools'))
  mkdirSync(join(root, 'pkg'))
  for (const [name, body] of Object.entries(TOOLS)) {
    writeFileSync(join(root, 'tools', name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(root, 'tools', name), 0o755)
  }
  writeFileSync(join(root, 'pkg', 'PKGBUILD'), "_upstream=0.0.0\npkgrel=1\nsha256sums=('0')\n")
})

afterEach(() => { rmSync(root, { recursive: true, force: true }) })

function prepare (oldPkgrel: string): { status: number | null, out: string } {
  const run = spawnSync('bash', [SCRIPT, join(root, 'pkg')], {
    encoding: 'utf8',
    env: { PATH: `${join(root, 'tools')}:${process.env['PATH'] ?? ''}`, UPSTREAM: '0.0.9', SHA256: 'abc', HOST_UID: '1000', OLD_UPSTREAM: '0.0.9', OLD_SHA256: 'def', OLD_PKGREL: oldPkgrel }
  })
  return { status: run.status, out: `${run.stdout}${run.stderr}` }
}

describe.skipIf(process.platform === 'win32')('packaging/aur/prepare.sh', () => {
  it('counts on from the pkgrel the AUR holds', () => {
    const { status, out } = prepare('2')
    expect(status, out).toBe(0)
    expect(readFileSync(join(root, 'pkg', 'PKGBUILD'), 'utf8')).toContain('pkgrel=3\n')
    expect(readFileSync(join(root, 'pkg', 'result'), 'utf8')).toBe('publish\n')
  })

  it('refuses a pkgrel from the AUR that is not a whole number', () => {
    for (const value of ['1.1', 'two', '1 + 1']) {
      const { status, out } = prepare(value)
      expect(status, value).not.toBe(0)
      expect(out, value).toContain('not a whole number')
    }
    expect(existsSync(join(root, 'pkg', 'result'))).toBe(false)
  })
})
