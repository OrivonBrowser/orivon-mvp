import { createHash, generateKeyPairSync } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { verifyManifest } from '../../../src/main/self-update/update-manifest.js'
import { TRUSTED_UPDATE_KEYS } from '../../../src/main/self-update/update-signing-key.js'
import { setupListBody, signSetupList, verifiedSetupList } from '../setup-list.mjs'
import { setupKeys } from '../setup-release.mjs'
import { embeddedKeys, expectedPackages, main, MANIFEST_NAME, manifestText, REPO, signedByAny, signManifest, SIGNATURE_NAME } from '../sign-update.mjs'

const VERSION = '1.2.0'
const pair = (): { pem: string, privatePem: string } => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return { pem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
}

let top = ''
let root = ''
let release = ''
let keyFile = ''
let key = pair()
let spare = pair()
let standing = ''
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), 'orivon-sign-'))
  root = join(top, 'repo')
  release = join(top, 'release')
  mkdirSync(join(root, 'build'), { recursive: true })
  mkdirSync(release)
  standing = join(top, 'windows-setup')
  key = pair()
  spare = pair()
  writeFileSync(join(root, 'build', 'update-signing-key.pub.pem'), key.pem)
  writeFileSync(join(root, 'build', 'spare-signing-key.pub.pem'), spare.pem)
  keyFile = join(top, 'private.pem')
  writeFileSync(keyFile, key.privatePem)
  for (const name of expectedPackages(VERSION)) writeFileSync(join(release, name), `package ${name}`)
  const files = expectedPackages(VERSION).map((name) => ({ name, sha256: createHash('sha256').update(`package ${name}`).digest('hex') }))
  writeFileSync(join(release, 'ipfs.json'), JSON.stringify({ cid: 'bafy', files }))
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { rmSync(top, { recursive: true, force: true }); vi.restoreAllMocks() })

const created: string[][] = []
beforeEach(() => { created.length = 0 })

/** `gh` over two folders: the tagged release, and `windows-setup`, which exists once its folder does. */
function gh (args: string[]): string {
  const after = (flag: string): string => args[args.indexOf(flag) + 1] ?? ''
  const folder = (tag: string): string => (tag === 'windows-setup' ? standing : release)
  const tag = args[2] ?? ''
  if (args[1] === 'list') return JSON.stringify([{ tagName: 'v1.2.0' }, ...(existsSync(standing) ? [{ tagName: 'windows-setup' }] : [])])
  if (args[1] === 'view') return JSON.stringify({ assets: readdirSync(folder(tag)).map((name) => ({ name })) })
  if (args[1] === 'create') { created.push(args); mkdirSync(standing) }
  if (args[1] === 'download') {
    args.forEach((arg, index) => {
      const name = args[index + 1] ?? ''
      if (arg === '--pattern' && existsSync(join(folder(tag), name))) copyFileSync(join(folder(tag), name), join(after('--dir'), name))
    })
  }
  if (args[1] === 'upload') {
    for (const path of args.slice(3, args.indexOf('--repo'))) copyFileSync(path, join(folder(tag), path.slice(path.lastIndexOf('/') + 1)))
  }
  return ''
}

/** A committed program in the scratch repository, with its .sha256 beside it. */
function commitProgram (bytes: string): void {
  const dir = join(root, 'packaging', 'windows-setup')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'Orivon-Setup.exe'), bytes)
  writeFileSync(join(dir, 'Orivon-Setup.exe.sha256'), `${createHash('sha256').update(bytes).digest('hex')}  Orivon-Setup.exe\n`)
}

const sign = async (extra: string[] = []): Promise<void> => { await main(['v1.2.0', '--key', keyFile, '--upload', ...extra], { gh, root }) }
const verify = async (extra: string[] = []): Promise<void> => { await main(['v1.2.0', '--verify', ...extra], { gh, root }) }

describe('sign-update.mjs', () => {
  it('names the five packages as electron-builder.yml does', () => {
    const yaml = readFileSync(join(process.cwd(), 'electron-builder.yml'), 'utf8')
    const pattern = (section: string): string => new RegExp(`^${section}:\\n(?:(?:[ \\t].*|)\\n)*?  artifactName: (.+)$`, 'm').exec(yaml)?.[1] ?? ''
    const fill = (text: string, arch: string, ext: string): string =>
      text.replace('${productName}', 'Orivon').replace('${version}', VERSION).replace('${arch}', arch).replace('${ext}', ext)
    expect([...expectedPackages(VERSION)]).toEqual(expect.arrayContaining([
      fill(pattern('appImage'), 'x86_64', 'AppImage'),
      fill(pattern('nsis'), 'x64', 'exe'),
      fill(pattern('dmg'), 'arm64', 'dmg'),
      fill(pattern('dmg'), 'x64', 'dmg')
    ]))
    expect(expectedPackages(VERSION)).toContain(`orivon_${VERSION}_amd64.deb`)
  })

  it('reads the keys the browser is built with', () => {
    expect(embeddedKeys()).toEqual(TRUSTED_UPDATE_KEYS)
  })

  it('attaches a list and a signature the browser accepts', async () => {
    await sign()
    const bytes = readFileSync(join(release, MANIFEST_NAME))
    const result = verifyManifest(bytes, readFileSync(join(release, SIGNATURE_NAME), 'utf8'), [key.pem])
    expect(result.ok).toBe(true)
    expect(result.ok && result.version).toBe(VERSION)
    expect(result.ok && result.files.map((file) => file.name)).toEqual([...expectedPackages(VERSION)].sort())
    await expect(verify()).resolves.toBeUndefined()
  })

  it('refuses to sign without all five packages, naming what is missing', async () => {
    const dir = join(top, 'packages')
    mkdirSync(dir)
    rmSync(join(release, 'orivon_1.2.0_amd64.deb'))
    await expect(main(['v1.2.0', '--key', keyFile, '--dir', dir], { gh, root }))
      .rejects.toThrow(/lacks orivon_1\.2\.0_amd64\.deb/)
  })

  it('refuses to sign a package the release\'s ipfs.json does not name', async () => {
    const dir = join(top, 'packages')
    mkdirSync(dir)
    writeFileSync(join(dir, 'orivon_1.2.0_amd64.deb'), 'something else')
    await expect(sign(['--dir', dir])).rejects.toThrow(/orivon_1\.2\.0_amd64\.deb is not the file/)
    expect(() => readFileSync(join(release, MANIFEST_NAME))).toThrow()
  })

  it('refuses a key the browser does not trust', async () => {
    writeFileSync(keyFile, pair().privatePem)
    await expect(sign()).rejects.toThrow(/not one the browser trusts/)
  })

  it('does not take a signature of other bytes for a signature of these', () => {
    const signature = signManifest('one\n', key.privatePem, [key.pem])
    expect(signedByAny(Buffer.from('one\n'), signature, [key.pem])).toBe(true)
    expect(signedByAny(Buffer.from('two\n'), signature, [key.pem])).toBe(false)
  })

  it('--verify refuses a changed list, and one that a re-run of the workflow left behind', async () => {
    await sign()
    const text = readFileSync(join(release, MANIFEST_NAME), 'utf8')
    writeFileSync(join(release, MANIFEST_NAME), `${text} `)
    await expect(verify()).rejects.toThrow(/does not verify/)
    writeFileSync(join(release, MANIFEST_NAME), text)
    const ipfs = JSON.parse(readFileSync(join(release, 'ipfs.json'), 'utf8')) as { files: Array<{ sha256: string }> }
    for (const file of ipfs.files) file.sha256 = '0'.repeat(64)
    writeFileSync(join(release, 'ipfs.json'), JSON.stringify(ipfs))
    await expect(verify()).rejects.toThrow(/sign again/)
  })

  it('--verify with --dir refuses packages that are not the listed ones', async () => {
    await sign()
    const dir = join(top, 'packages')
    mkdirSync(dir)
    for (const name of expectedPackages(VERSION)) writeFileSync(join(dir, name), 'other')
    await expect(verify(['--dir', dir])).rejects.toThrow(/does not match the published list/)
  })

  it.each([[[]], [['1.2']], [['v1.2.0', '--key']], [['v1.2.0', '--nope']]])('refuses the arguments %j', async (argv) => {
    await expect(main(argv, { gh, root })).rejects.toThrow(/usage/)
  })

  describe('the setup list', () => {
    const listIn = (folder: string): string => readFileSync(join(folder, 'orivon-setup.txt'), 'utf8')
    const body = (version = VERSION): string => {
      const name = `Orivon-Setup-${version}-x64.exe`
      return setupListBody(version, { name, size: `package ${name}`.length, sha256: createHash('sha256').update(`package ${name}`).digest('hex') }, REPO)
    }

    it('is signed for the release\'s Windows package and published in both places', async () => {
      commitProgram('setup program')
      await sign()
      expect(verifiedSetupList(listIn(release), setupKeys(root))).toBe(body())
      expect(listIn(standing)).toBe(listIn(release))
      expect(readFileSync(join(standing, 'Orivon-Setup.exe'), 'utf8')).toBe('setup program')
      expect(created).toEqual([expect.arrayContaining(['create', 'windows-setup', '--prerelease', '--latest=false'])])
      await expect(verify()).resolves.toBeUndefined()
    })

    it('reuses the standing release, and clobbers an equal or older list in it', async () => {
      await sign()
      await sign()
      expect(created).toHaveLength(1)
      expect(existsSync(join(standing, 'Orivon-Setup.exe'))).toBe(false)
    })

    it('leaves a newer list where it is and says so, and --verify accepts it', async () => {
      mkdirSync(standing)
      const newer = signSetupList(body('1.10.0'), key.privatePem)
      writeFileSync(join(standing, 'orivon-setup.txt'), newer)
      await sign()
      expect(listIn(standing)).toBe(newer)
      expect(vi.mocked(console.log).mock.calls.flat().join(' ')).toContain('it holds 1.10.0, newer than 1.2.0')
      await expect(verify()).resolves.toBeUndefined()
    })

    it('replaces a list no key of the program signed, whatever version it says', async () => {
      mkdirSync(standing)
      writeFileSync(join(standing, 'orivon-setup.txt'), signSetupList(body('9.0.0'), pair().privatePem))
      await sign()
      expect(listIn(standing)).toBe(listIn(release))
    })

    it('is signed alone by the spare key, which the browser does not trust', async () => {
      writeFileSync(keyFile, spare.privatePem)
      await sign()
      expect(verifiedSetupList(listIn(release), setupKeys(root))).toBe(body())
      expect(listIn(standing)).toBe(listIn(release))
      expect(existsSync(join(release, MANIFEST_NAME))).toBe(false)
      expect(embeddedKeys(root)).toEqual([key.pem])
    })

    it('refuses to publish anything over a program that is not the committed one', async () => {
      commitProgram('setup program')
      mkdirSync(standing)
      writeFileSync(join(standing, 'Orivon-Setup.exe'), 'another program')
      await expect(sign()).rejects.toThrow(/bytes never change/)
      expect(existsSync(join(release, 'orivon-setup.txt'))).toBe(false)
      expect(existsSync(join(release, MANIFEST_NAME))).toBe(false)
    })

    it('refuses a committed program its .sha256 does not name', async () => {
      commitProgram('setup program')
      writeFileSync(join(root, 'packaging', 'windows-setup', 'Orivon-Setup.exe'), 'changed')
      await expect(sign()).rejects.toThrow(/\.sha256 names/)
    })

    it.each([
      ['an older one', () => writeFileSync(join(standing, 'orivon-setup.txt'), signSetupList(body('1.1.0'), key.privatePem)), /still lists 1\.1\.0/],
      ['a changed one', () => writeFileSync(join(standing, 'orivon-setup.txt'), `${listIn(release)}for x86 1\n`), /no orivon-setup\.txt signed/],
      ['none', () => rmSync(join(standing, 'orivon-setup.txt')), /no orivon-setup\.txt signed/]
    ])('--verify refuses a standing release holding %s', async (_what, change, message) => {
      await sign()
      change()
      await expect(verify()).rejects.toThrow(message)
    })

    it('--verify refuses a release whose own list was changed', async () => {
      await sign()
      writeFileSync(join(release, 'orivon-setup.txt'), `${listIn(release)}for x86 1\n`)
      await expect(verify()).rejects.toThrow(/does not verify under the setup program's keys/)
    })
  })

  it('writes the list sorted by name with a final newline', () => {
    const text = manifestText('1.0.0', [{ name: 'b', size: 1, sha256: 'x' }, { name: 'a', size: 2, sha256: 'y' }])
    expect((JSON.parse(text) as { files: Array<{ name: string }> }).files.map((file) => file.name)).toEqual(['a', 'b'])
    expect(text.endsWith('}\n')).toBe(true)
  })
})
