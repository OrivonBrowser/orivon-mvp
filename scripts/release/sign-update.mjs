/**
 * Signs a release's package list, so an installed Orivon may install that release's update, and the list the Windows
 * setup program reads (setup-list.mjs, setup-release.mjs).
 *
 *   node scripts/release/sign-update.mjs <tag> --key <private-key.pem> [--dir <folder>] [--upload]
 *   node scripts/release/sign-update.mjs <tag> --verify [--dir <folder>]
 *
 * Run by the maintainer on their own machine after the release workflow has attached the five packages and ipfs.json.
 * Packages are downloaded with `gh` into --dir (or a fresh temporary folder); one already there is used as it is. It
 * refuses to sign unless all five are there and each one's SHA-256 is the one the release's own ipfs.json gives,
 * writes `orivon-update.json`, `orivon-update.json.sig` (an Ed25519 signature over the exact bytes) and
 * `orivon-setup.txt` into the same folder, and with --upload attaches them to the release and keeps the setup list in
 * the `windows-setup` release. --verify checks what is published against the public keys and the release's ipfs.json,
 * and against the packages in --dir when given. The spare key signs the setup list alone, since the browser does not
 * trust it. The private key is never in a repository. Node built-ins and `gh` only: nothing is imported from src/.
 */
import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isInvokedDirectly } from '../lib/cli.mjs'
import { SETUP_LIST_NAME, setupListBody, signSetupList, verifiedSetupList, windowsPackage } from './setup-list.mjs'
import { planStanding, publicKeys, publishStanding, setupKeys, verifyStanding } from './setup-release.mjs'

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
  return publicKeys(join(root, 'build', 'update-signing-key.pub.pem'))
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

const publicHalf = (privateKeyPem) => createPublicKey(createPrivateKey(privateKeyPem)).export({ type: 'spki', format: 'pem' }).toString().trim()

/** Signs `text` with the PEM private key, refusing a key whose public half the browser does not trust. */
export function signManifest (text, privateKeyPem, keys = embeddedKeys()) {
  if (!keys.some((pem) => pem.trim() === publicHalf(privateKeyPem))) throw new Error('refusing to sign: this key is not one the browser trusts (build/update-signing-key.pub.pem)')
  const bytes = Buffer.from(text)
  const signature = sign(null, bytes, createPrivateKey(privateKeyPem)).toString('base64')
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

const runGh = (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] })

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

/** The setup list's words for a release whose signed package list is `files`. */
function setupBodyOf (version, files) {
  const file = files.find((entry) => entry.name === windowsPackage(version))
  if (file === undefined) throw new Error(`no ${windowsPackage(version)} among the packages`)
  return setupListBody(version, file, REPO)
}

/** Checks the release's own setup list, and the one the `windows-setup` release holds. */
function checkSetup (gh, tag, version, files, keys, root) {
  const read = published(gh, tag, [SETUP_LIST_NAME])
  const body = verifiedSetupList(read(SETUP_LIST_NAME).toString('utf8'), keys)
  if (body === null) throw new Error(`the ${SETUP_LIST_NAME} of ${tag} does not verify under the setup program's keys`)
  const expected = setupBodyOf(version, files)
  if (body !== expected) throw new Error(`the ${SETUP_LIST_NAME} of ${tag} is not the list for its Windows package: sign again`)
  verifyStanding(gh, { repo: REPO, tag, version, expected, keys, root })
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
  return manifest.files
}

export async function main (argv, { gh = runGh, root = ROOT } = {}) {
  const { options, tag } = parseArgs(argv)
  const version = tag.replace(/^v/, '')
  const keys = embeddedKeys(root)
  if (keys.length === 0) throw new Error('no public key found in build/update-signing-key.pub.pem')

  if (options.verify) {
    const files = await check(gh, tag, version, keys, options.dir)
    checkSetup(gh, tag, version, files, setupKeys(root), root)
    console.log(`${tag}: the published lists verify under the trusted keys and match ipfs.json${options.dir === undefined ? '' : ' and the packages in --dir'}.`)
    return
  }

  if (options.key === undefined) throw new Error('--key <private-key.pem> is required to sign')
  const privatePem = readFileSync(options.key, 'utf8')
  const forSetup = setupKeys(root)
  const inBrowser = keys.some((pem) => pem.trim() === publicHalf(privatePem))
  const inSetup = forSetup.some((pem) => pem.trim() === publicHalf(privatePem))
  if (!inBrowser && !inSetup) throw new Error('refusing to sign: this key is not one the browser trusts (build/update-signing-key.pub.pem), nor one the setup program does (build/spare-signing-key.pub.pem)')
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'orivon-packages-'))
  mkdirSync(dir, { recursive: true })
  download(gh, tag, dir, expectedPackages(version).filter((name) => !existsSync(join(dir, name))))
  const ipfs = JSON.parse(published(gh, tag, ['ipfs.json'])('ipfs.json').toString('utf8'))
  const files = await hashPackages(dir, version, ipfs)

  const written = []
  const write = (name, text) => {
    const path = join(dir, name)
    writeFileSync(path, text)
    written.push(path)
  }
  if (inBrowser) {
    const text = manifestText(version, files)
    write(MANIFEST_NAME, text)
    write(SIGNATURE_NAME, signManifest(text, privatePem, keys))
  } else {
    console.log(`${MANIFEST_NAME} is not signed: the browser does not trust this key.`)
  }
  let setupList = null
  if (inSetup) {
    setupList = signSetupList(setupBodyOf(version, files), privatePem)
    write(SETUP_LIST_NAME, setupList)
  } else {
    console.log(`${SETUP_LIST_NAME} is not signed: the setup program does not trust this key.`)
  }
  console.log(`wrote ${written.join(', ')}`)
  if (!options.upload) return
  // Every refusal the standing release can raise comes before anything is attached anywhere.
  const standing = setupList === null ? null : planStanding(gh, { repo: REPO, version, keys: forSetup, root })
  gh(['release', 'upload', tag, ...written, '--repo', REPO, '--clobber'])
  if (standing !== null) publishStanding(gh, { repo: REPO, version, list: join(dir, SETUP_LIST_NAME), plan: standing })
  console.log(`${tag}: attached. Run again with --verify to check what is published.`)
}

if (isInvokedDirectly(import.meta.url)) {
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
