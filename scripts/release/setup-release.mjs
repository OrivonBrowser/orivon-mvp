/**
 * The `windows-setup` release (packaging/windows-setup/README.md): a standing pre-release that always holds the last
 * signed setup list and the setup program. sign-update.mjs publishes to it and checks it through here.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SETUP_LIST_NAME, SETUP_PROGRAM_NAME, SETUP_RELEASE_TAG, verifiedSetupList } from './setup-list.mjs'

const TITLE = 'Orivon setup for Windows'
const NOTES = `${SETUP_PROGRAM_NAME} and the signed list it reads. Its bytes never change.\nOrivon's releases are the other entries of this page.`

/** Every public key block of a .pem file. */
export function publicKeys (path) {
  const text = readFileSync(path, 'utf8')
  return [...text.matchAll(/-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----/g)].map((match) => `${match[0]}\n`)
}

/** The two keys built into the program (src/keys.h): the first of each file, since a later one in it is not in the program. */
export function setupKeys (root) {
  return ['update-signing-key.pub.pem', 'spare-signing-key.pub.pem'].flatMap((name) => publicKeys(join(root, 'build', name)).slice(0, 1))
}

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

/** The committed program and its hash, or null while it is not committed; throws when it is not the one its .sha256 names. */
export function committedProgram (root) {
  const path = join(root, 'packaging', 'windows-setup', SETUP_PROGRAM_NAME)
  if (!existsSync(path)) return null
  const hash = sha256(path)
  const named = readFileSync(`${path}.sha256`, 'utf8').trim().split(/\s+/)[0]
  if (hash !== named) throw new Error(`${path} is not the file ${SETUP_PROGRAM_NAME}.sha256 names`)
  return { path, sha256: hash }
}

/** The names of the standing release's files, or null when there is no such release. */
function standingAssets (gh, repo) {
  const tags = JSON.parse(gh(['release', 'list', '--repo', repo, '--limit', '1000', '--json', 'tagName'])).map((release) => release.tagName)
  if (!tags.includes(SETUP_RELEASE_TAG)) return null
  return JSON.parse(gh(['release', 'view', SETUP_RELEASE_TAG, '--repo', repo, '--json', 'assets'])).assets.map((asset) => asset.name)
}

function downloaded (gh, repo, name) {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-standing-'))
  gh(['release', 'download', SETUP_RELEASE_TAG, '--repo', repo, '--dir', dir, '--clobber', '--pattern', name])
  return join(dir, name)
}

const versionOf = (body) => /^version (\d+)\.(\d+)\.(\d+)$/m.exec(body)?.slice(1).map(Number)

/** Negative, zero or positive as `a` is older than, the same as or newer than `b` (three numbers each). */
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** The standing list, when it is there and one of `keys` signed it. */
function standingList (gh, repo, assets, keys) {
  if (!assets.includes(SETUP_LIST_NAME)) return null
  const body = verifiedSetupList(readFileSync(downloaded(gh, repo, SETUP_LIST_NAME), 'utf8'), keys)
  if (body === null) return null
  const version = versionOf(body)
  return version === undefined ? null : { body, version }
}

function checkPublishedProgram (gh, repo, program) {
  if (sha256(downloaded(gh, repo, SETUP_PROGRAM_NAME)) !== program.sha256) {
    throw new Error(`refusing: the ${SETUP_PROGRAM_NAME} in the release ${SETUP_RELEASE_TAG} is not the committed one, and its bytes never change`)
  }
}

/** Reads what the standing release holds and refuses before anything is uploaded; `publishStanding` carries it out. */
export function planStanding (gh, { repo, version, keys, root }) {
  const program = committedProgram(root)
  const assets = standingAssets(gh, repo)
  if (assets !== null && assets.includes(SETUP_PROGRAM_NAME) && program !== null) checkPublishedProgram(gh, repo, program)
  const current = assets === null ? null : standingList(gh, repo, assets, keys)
  const newer = current !== null && compare(current.version, version.split('.').map(Number)) > 0
  return {
    create: assets === null,
    replaceList: !newer,
    newer: newer ? current.version.join('.') : null,
    addProgram: program !== null && !(assets ?? []).includes(SETUP_PROGRAM_NAME) ? program.path : null
  }
}

export function publishStanding (gh, { repo, version, list, plan }) {
  if (plan.create) gh(['release', 'create', SETUP_RELEASE_TAG, '--repo', repo, '--prerelease', '--latest=false', '--title', TITLE, '--notes', NOTES])
  const files = [...(plan.replaceList ? [list] : []), ...(plan.addProgram === null ? [] : [plan.addProgram])]
  if (files.length > 0) gh(['release', 'upload', SETUP_RELEASE_TAG, ...files, '--repo', repo, '--clobber'])
  if (!plan.replaceList) console.log(`${SETUP_RELEASE_TAG} keeps its list: it holds ${plan.newer}, newer than ${version}.`)
}

/** Throws unless the standing release holds `expected` or a newer signed list, and the committed program. */
export function verifyStanding (gh, { repo, version, expected, keys, root }) {
  const assets = standingAssets(gh, repo)
  if (assets === null) throw new Error(`there is no release ${SETUP_RELEASE_TAG}: run again with --upload`)
  const current = standingList(gh, repo, assets, keys)
  if (current === null) throw new Error(`the release ${SETUP_RELEASE_TAG} has no ${SETUP_LIST_NAME} signed by the setup program's keys: run again with --upload`)
  const order = compare(current.version, version.split('.').map(Number))
  if (order < 0) throw new Error(`the release ${SETUP_RELEASE_TAG} still lists ${current.version.join('.')}, older than ${version}: run again with --upload`)
  if (order === 0 && current.body !== expected) throw new Error(`the ${SETUP_LIST_NAME} of ${SETUP_RELEASE_TAG} is not the list of ${version}: run again with --upload`)
  if (order > 0) console.log(`${SETUP_RELEASE_TAG} holds the list of the newer ${current.version.join('.')}.`)
  const program = committedProgram(root)
  if (program === null) return
  if (!assets.includes(SETUP_PROGRAM_NAME)) throw new Error(`the release ${SETUP_RELEASE_TAG} lacks ${SETUP_PROGRAM_NAME}: run again with --upload`)
  checkPublishedProgram(gh, repo, program)
}
