import { createHash, generateKeyPairSync } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { verifyManifest } from '../../../src/main/self-update/update-manifest.js'
import { TRUSTED_UPDATE_KEYS } from '../../../src/main/self-update/update-signing-key.js'
import { embeddedKeys, expectedPackages, main, MANIFEST_NAME, manifestText, signedByAny, signManifest, SIGNATURE_NAME } from '../sign-update.mjs'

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
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), 'orivon-sign-'))
  root = join(top, 'repo')
  release = join(top, 'release')
  mkdirSync(join(root, 'build'), { recursive: true })
  mkdirSync(release)
  key = pair()
  writeFileSync(join(root, 'build', 'update-signing-key.pub.pem'), key.pem)
  keyFile = join(top, 'private.pem')
  writeFileSync(keyFile, key.privatePem)
  for (const name of expectedPackages(VERSION)) writeFileSync(join(release, name), `package ${name}`)
  const files = expectedPackages(VERSION).map((name) => ({ name, sha256: createHash('sha256').update(`package ${name}`).digest('hex') }))
  writeFileSync(join(release, 'ipfs.json'), JSON.stringify({ cid: 'bafy', files }))
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { rmSync(top, { recursive: true, force: true }); vi.restoreAllMocks() })

/** `gh` over the folder that stands for the release. */
function gh (args: string[]): void {
  const after = (flag: string): string => args[args.indexOf(flag) + 1] ?? ''
  if (args[1] === 'download') {
    args.forEach((arg, index) => {
      const name = args[index + 1] ?? ''
      if (arg === '--pattern' && existsSync(join(release, name))) copyFileSync(join(release, name), join(after('--dir'), name))
    })
  } else {
    for (const path of args.slice(3, 5)) copyFileSync(path, join(release, path.slice(path.lastIndexOf('/') + 1)))
  }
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

  it('writes the list sorted by name with a final newline', () => {
    const text = manifestText('1.0.0', [{ name: 'b', size: 1, sha256: 'x' }, { name: 'a', size: 2, sha256: 'y' }])
    expect((JSON.parse(text) as { files: Array<{ name: string }> }).files.map((file) => file.name)).toEqual(['a', 'b'])
    expect(text.endsWith('}\n')).toBe(true)
  })
})
