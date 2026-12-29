/**
 * Signs a release's package list, so an installed Orivon may install that release's update.
 *
 *   node scripts/release/sign-update.mjs <tag> --key <private-key.pem> [--dir <folder>] [--upload]
 *   node scripts/release/sign-update.mjs <tag> --verify [--dir <folder>]
 *
 * Run by the maintainer on their own machine after the release workflow has attached the five packages and ipfs.json.
 * Packages are downloaded with `gh` into --dir (or a fresh temporary folder); one already there is used as it is. It
 * refuses to sign unless all five are there and each one's SHA-256 is the one the release's own ipfs.json gives,
 * writes `orivon-update.json` and `orivon-update.json.sig` (an Ed25519 signature over the exact bytes) into the same
 * folder, and with --upload attaches both to the release. --verify checks what is published against the public key of
 * build/update-signing-key.pub.pem and the release's ipfs.json, and against the packages in --dir when given. The
 * private key is never in a repository. Node built-ins and `gh` only: nothing is imported from src/.
 */
import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isInvokedDirectly } from '../lib/cli.mjs'

export const MANIFEST_NAME = 'orivon-update.json'
export const SIGNATURE_NAME = 'orivon-update.json.sig'
export const MANIFEST_FORMAT = 'orivon-update/1'
export const REPO = 'OrivonBrowser/orivon-mvp'
const PLAIN_TAG = /^v?\d+\.\d+\.\d+$/
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** The five packages a release has, by the names electron-builder.yml gives them. */
export function expectedPackages (version) {
  return [
    `Orivon-${version}-x86_64.AppImage`,
    `orivon_${version}_amd64.deb`,
    `Orivon-Setup-${version}-x64.exe`,
    `Orivon-${version}-arm64.dmg`,
    `Orivon-${version}-x64.dmg`
  ]
}

/** The list's text for `files` ({ name, size, sha256 }), sorted by name, two-space JSON with a final newline. */
export function manifestText (version, files) {
  const sorted = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return `${JSON.stringify({ format: MANIFEST_FORMAT, version, files: sorted.map(({ name, size, sha256 }) => ({ name, size, sha256 })) }, null, 2)}\n`
}

/** The public keys the browser trusts: every block of the key file it is built from. */
export function embeddedKeys (root = ROOT) {
  const text = readFileSync(join(root, 'build', 'update-signing-key.pub.pem'), 'utf8')
  return [...text.matchAll(/-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----/g)].map((match) => `${match[0]}\n`)
}

/** Whether `signatureText` signs `bytes` under one of `keys`. */
export function signedByAny (bytes, signatureText, keys) {
  const signature = Buffer.from(signatureText.trim(), 'base64')
  return keys.some((pem) => { try { return verify(null, bytes, createPublicKey(pem), signature) } catch { return false } })
}

async function sha256Of (path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

/** `{ name, size, sha256 }` of each expected package in `dir`, each held to ipfs.json's; throws naming what is wrong. */
export async function hashPackages (dir, version, ipfs) {
  const missing = expectedPackages(version).filter((name) => !existsSync(join(dir, name)))
  if (missing.length > 0) throw new Error(`refusing to sign: ${dir} lacks ${missing.join(', ')}`)
  const listed = new Map((Array.isArray(ipfs?.files) ? ipfs.files : []).map((file) => [file.name, file.sha256]))
  const files = []
  for (const name of expectedPackages(version)) {
    const sha256 = await sha256Of(join(dir, name))
    if (listed.get(name) !== sha256) throw new Error(`refusing to sign: ${name} is not the file the release's ipfs.json names (${listed.get(name) ?? 'not listed'}, found ${sha256})`)
    files.push({ name, size: statSync(join(dir, name)).size, sha256 })
  }
  return files
}

/** Signs `text` with the PEM private key, refusing a key whose public half the browser does not trust. */
export function signManifest (text, privateKeyPem, keys = embeddedKeys()) {
  const privateKey = createPrivateKey(privateKeyPem)
  const publicPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString()
  if (!keys.some((pem) => pem.trim() === publicPem.trim())) throw new Error('refusing to sign: this key is not one the browser trusts (build/update-signing-key.pub.pem)')
  const bytes = Buffer.from(text)
  const signature = sign(null, bytes, privateKey).toString('base64')
  if (!signedByAny(bytes, signature, keys)) throw new Error('the signature made does not verify under the trusted keys')
  return `${signature}\n`
}

const USAGE = 'usage: sign-update.mjs <tag, like v1.2.0> --key <private-key.pem> [--dir <folder>] [--upload]  |  <tag> --verify [--dir <folder>]'

function parseArgs (argv) {
  const options = { upload: false, verify: false }
  const positional = []
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--upload') options.upload = true
    else if (arg === '--verify') options.verify = true
    else if (arg === '--key' || arg === '--dir') {
      const value = argv[++index]
      if (value === undefined) throw new Error(USAGE)
      options[arg.slice(2)] = value
    } else if (arg.startsWith('--')) throw new Error(USAGE)
    else positional.push(arg)
  }
  if (positional.length !== 1 || !PLAIN_TAG.test(positional[0])) throw new Error(USAGE)
  return { options, tag: positional[0] }
}

const runGh = (args) => { execFileSync('gh', args, { stdio: 'inherit' }) }

function download (gh, tag, dir, names) {
  if (names.length === 0) return
  gh(['release', 'download', tag, '--repo', REPO, '--dir', dir, '--clobber', ...names.flatMap((name) => ['--pattern', name])])
}

/** The named files of the release, downloaded into a folder made for this run: what is read from them is never a file left from before. */
function published (gh, tag, names) {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-release-'))
  download(gh, tag, dir, names)
  return (name) => readFileSync(join(dir, name))
}

async function check (gh, tag, version, keys, dir) {
  const read = published(gh, tag, [MANIFEST_NAME, SIGNATURE_NAME, 'ipfs.json'])
  const bytes = read(MANIFEST_NAME)
  if (!signedByAny(bytes, read(SIGNATURE_NAME).toString('utf8'), keys)) throw new Error(`the published signature of ${tag} does not verify under the trusted keys`)
  const manifest = JSON.parse(bytes.toString('utf8'))
  if (manifest.format !== MANIFEST_FORMAT || manifest.version !== version) throw new Error('the published list is for another format or version')
  const names = manifest.files.map((file) => file.name).sort()
  if (JSON.stringify(names) !== JSON.stringify(expectedPackages(version).sort())) throw new Error(`the published list names ${names.join(', ')}, not the five packages`)
  const ipfs = new Map(JSON.parse(read('ipfs.json').toString('utf8')).files.map((file) => [file.name, file.sha256]))
  for (const file of manifest.files) {
    if (ipfs.get(file.name) !== file.sha256) throw new Error(`${file.name}: the signed hash is not the one the release's ipfs.json gives (sign again)`)
    if (dir !== undefined && (statSync(join(dir, file.name)).size !== file.size || await sha256Of(join(dir, file.name)) !== file.sha256)) throw new Error(`${file.name} in ${dir} does not match the published list`)
  }
}

export async function main (argv, { gh = runGh, root = ROOT } = {}) {
  const { options, tag } = parseArgs(argv)
  const version = tag.replace(/^v/, '')
  const keys = embeddedKeys(root)
  if (keys.length === 0) throw new Error('no public key found in build/update-signing-key.pub.pem')

  if (options.verify) {
    await check(gh, tag, version, keys, options.dir)
    console.log(`${tag}: the published list verifies under the trusted key and matches ipfs.json${options.dir === undefined ? '' : ' and the packages in --dir'}.`)
    return
  }

  if (options.key === undefined) throw new Error('--key <private-key.pem> is required to sign')
  const privatePem = readFileSync(options.key, 'utf8')
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'orivon-packages-'))
  mkdirSync(dir, { recursive: true })
  download(gh, tag, dir, expectedPackages(version).filter((name) => !existsSync(join(dir, name))))
  const ipfs = JSON.parse(published(gh, tag, ['ipfs.json'])('ipfs.json').toString('utf8'))

  const text = manifestText(version, await hashPackages(dir, version, ipfs))
  const signature = signManifest(text, privatePem, keys)
  const list = join(dir, MANIFEST_NAME)
  const signatureFile = join(dir, SIGNATURE_NAME)
  writeFileSync(list, text)
  writeFileSync(signatureFile, signature)
  console.log(`wrote ${list} and ${signatureFile}`)
  if (options.upload) {
    gh(['release', 'upload', tag, list, signatureFile, '--repo', REPO, '--clobber'])
    console.log(`${tag}: attached. Run again with --verify to check what is published.`)
  }
}

if (isInvokedDirectly(import.meta.url)) {
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
