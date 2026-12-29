// test:changed reads build/linux/orivon-install-update
//
// The helper runs as root on whatever a caller hands it. It is run here from a copy whose fixed paths point into a
// temporary folder, with stand-ins for the package tools on its PATH; the packed script has no setting that would let a
// caller do the same. Signatures are real and openssl verifies them.
import { spawn, spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const script = resolve(fileURLToPath(new URL('../../..', import.meta.url)), 'build/linux/orivon-install-update')
const has = (program: string): boolean => spawnSync('sh', ['-c', `command -v ${program}`]).status === 0
const runs = process.platform === 'linux' && has('openssl') && has('dpkg')

const keys = generateKeyPairSync('ed25519')
const other = generateKeyPairSync('ed25519')
const DEB = 'orivon_2.0.0_amd64.deb'

const roots: string[] = []
afterAll(() => { for (const made of roots) rmSync(made, { recursive: true, force: true }) })

interface Setup {
  readonly folder: string
  readonly installed: string
  /** The arguments apt-get got, or undefined when it was not run. */
  readonly run: () => { code: number | null, apt: string | undefined }
  readonly app: string
  readonly scratch: string
}

function setUp (over: { installed?: string, deb?: string, listed?: string, key?: typeof keys, version?: string } = {}): Setup {
  const top = mkdtempSync(join(tmpdir(), 'orivon-helper-'))
  roots.push(top)
  const [folder, app, stubs, scratch] = ['staged', 'opt/Orivon', 'stubs', 'scratch'].map((name) => { const path = join(top, name); mkdirSync(path, { recursive: true }); return path }) as [string, string, string, string]
  mkdirSync(join(app, 'resources'))
  writeFileSync(join(app, 'resources/update-signing-key.pub.pem'), keys.publicKey.export({ type: 'spki', format: 'pem' }))

  // A stand-in .deb is a text file holding its package name and version.
  const version = over.version ?? '2.0.0'
  const data = over.deb ?? `orivon ${version}\n`
  const list = `${JSON.stringify({ format: 'orivon-update/1', version, files: [{ name: `orivon_${version}_amd64.deb`, size: data.length, sha256: createHash('sha256').update(over.listed ?? data).digest('hex') }] }, null, 2)}\n`
  writeFileSync(join(folder, 'orivon-update.json'), list)
  writeFileSync(join(folder, 'orivon-update.json.sig'), `${sign(null, Buffer.from(list), (over.key ?? keys).privateKey).toString('base64')}\n`)
  writeFileSync(join(folder, `orivon_${version}_amd64.deb`), data)

  const aptLog = join(top, 'apt.log')
  const stub = (name: string, body: string): void => { writeFileSync(join(stubs, name), `#!/bin/sh\n${body}\n`); chmodSync(join(stubs, name), 0o755) }
  stub('dpkg-deb', 'read -r package version <"$2"; if [ "$3" = Package ]; then echo "$package"; else echo "$version"; fi')
  stub('dpkg-query', `printf %s '${over.installed ?? '1.0.0'}'`)
  stub('apt-get', `echo "$@" >'${aptLog}'`)
  stub('systemctl', 'echo running')
  stub('systemd-inhibit', 'exit 1')
  stub('logger', 'exit 0')
  stub('sleep', 'exit 0')

  const copy = join(top, 'helper')
  const text = readFileSync(script, 'utf8')
    .replace('PATH=/usr/sbin:', `PATH=${stubs}:/usr/sbin:`)
    .replace('APP=/opt/Orivon', `APP=${app}`)
    .replace('WORK_PARENT=/var/tmp', `WORK_PARENT=${scratch}`)
    .replace('LOCK=/run/orivon-install-update.lock', `LOCK=${top}/lock`)
  writeFileSync(copy, text)
  return {
    folder,
    app,
    scratch,
    installed: over.installed ?? '1.0.0',
    run: () => {
      const result = spawnSync('sh', [copy, folder], { encoding: 'utf8' })
      return { code: result.status, apt: existsSync(aptLog) ? readFileSync(aptLog, 'utf8') : undefined }
    }
  }
}

describe.runIf(runs)('the .deb\'s update helper', () => {
  it('installs a newer package the list names, from a copy of its own, and cleans up', () => {
    const all = setUp()
    const { code, apt } = all.run()
    expect(code).toBe(0)
    expect(apt).toContain(`install ${all.scratch}/orivon-update.`)
    expect(apt).toContain('--no-remove')
    expect(apt).toContain(DEB)
    expect(readdirSync(all.scratch)).toEqual([])
  })

  it.each([
    ['a list another key signed', { key: other }, 12],
    ['a changed package', { listed: 'orivon 2.0.0\nwas\n' }, 13],
    ['another package', { deb: 'evil 2.0.0\n' }, 14],
    ['a package of another version', { deb: 'orivon 3.0.0\n' }, 14],
    ['an older version', { installed: '2.1.0' }, 15],
    ['the installed version', { installed: '2.0.0' }, 15]
  ])('refuses %s', (_name, over, expected) => {
    const { code, apt } = setUp(over).run()
    expect(code).toBe(expected)
    expect(apt).toBeUndefined()
  })

  it('says the package manager is busy apart from a failed install', () => {
    for (const [words, code] of [['E: Could not get lock /var/lib/dpkg/lock-frontend', 19], ['E: broken', 18]] as const) {
      const all = setUp()
      writeFileSync(join(all.folder, '..', 'stubs', 'apt-get'), `#!/bin/sh\necho '${words}' >&2\nexit 100\n`)
      expect(all.run().code).toBe(code)
    }
  })

  it('refuses an older version before it copies the package', () => {
    const all = setUp({ installed: '2.1.0' })
    rmSync(join(all.folder, DEB))
    expect(all.run().code).toBe(15)
  })

  it('refuses a package longer than the list says', () => {
    const all = setUp()
    writeFileSync(join(all.folder, DEB), 'orivon 2.0.0\nand more\n')
    expect(all.run().code).toBe(11)
  })

  it('stops while another run holds the lock', async () => {
    const all = setUp()
    const lock = join(all.folder, '..', 'lock')
    const holder = spawn('flock', [lock, 'sleep', '30'], { stdio: 'ignore', detached: true })
    await new Promise((resolve) => setTimeout(resolve, 500))
    try {
      expect(all.run().code).toBe(20)
    } finally {
      process.kill(-(holder.pid as number), 'SIGKILL')
    }
  })

  it('refuses a list changed after it was signed', () => {
    const all = setUp()
    writeFileSync(join(all.folder, 'orivon-update.json'), readFileSync(join(all.folder, 'orivon-update.json'), 'utf8').replace('2.0.0', '9.0.0'))
    expect(all.run().code).toBe(12)
  })

  it.each(['orivon-update.json', 'orivon-update.json.sig', DEB])('refuses a link in place of %s', (name) => {
    const all = setUp()
    const real = join(all.folder, '..', 'elsewhere')
    copyFileSync(join(all.folder, name), real)
    rmSync(join(all.folder, name))
    symlinkSync(real, join(all.folder, name))
    const { code, apt } = all.run()
    expect(code).toBe(11)
    expect(apt).toBeUndefined()
  })

  it('refuses anything but one absolute folder', () => {
    for (const args of [[], ['relative'], ['/nowhere'], ['/tmp', '/tmp']]) {
      expect(spawnSync('sh', [script, ...args]).status).toBe(10)
    }
  })

  describe('while Orivon runs', () => {
    let all: Setup
    let program: ReturnType<typeof spawn>
    beforeAll(async () => {
      all = setUp()
      const copy = join(all.app, 'orivon')
      // bash, waiting for a line that never comes: a coreutils program may go by its name, which this copy does not keep.
      copyFileSync('/bin/bash', copy)
      chmodSync(copy, 0o755)
      program = spawn(copy, ['-c', 'read -r line'], { stdio: ['pipe', 'ignore', 'ignore'] })
      await new Promise((resolve) => program.once('spawn', resolve))
    })
    afterAll(() => { program.kill('SIGKILL') })

    it('waits, then gives up without installing', () => {
      const { code, apt } = all.run()
      expect(program.exitCode).toBeNull()
      expect(code).toBe(16)
      expect(apt).toBeUndefined()
    })
  })
})
