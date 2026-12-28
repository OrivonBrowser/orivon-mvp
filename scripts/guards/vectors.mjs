#!/usr/bin/env node
// Independently recomputes every row of src/broker/policy/derive-vectors.json.
//
// THIS IS A VERIFIER, NOT A GENERATOR -- no mode writes the table. A
// generator could be pointed at a failing row and re-run, which is
// precisely the move derive.test.ts's header forbids; this script can only
// say "the table matches an independent implementation" or "it does not".
// The frozen table's whole value is that it was computed by something
// other than the code under test, and that independence has to be
// enforced here rather than claimed in a comment, because the table is
// frozen forever and its provenance could never be re-established later.
//
// INDEPENDENCE RULES, enforced by the self-check at the bottom of this file:
//   - node:crypto only. `hkdfSync`, plus PKCS#8 import for point derivation.
//     derive.ts uses WebCrypto (globalThis.crypto.subtle). Two stacks.
//   - This file must never import src/broker/policy/derive.ts, directly or
//     transitively -- that would be checking the code against itself.
//
// WHAT IT DOES NOT CATCH: a change made consistently to derive.ts, this
// file and the table at once. Nothing automated can; the controls are
// human (derive.test.ts's header, ADR-0010, and review rejecting any edit
// to the frozen table).
//
// The construction below is transcribed from ADR-0010, not from derive.ts
// -- if the two disagree, that disagreement is the point of this file.

import { createPrivateKey, createPublicKey, hkdfSync } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isInvokedDirectly } from '../lib/cli.mjs'

const TABLE = new URL('../../src/broker/policy/derive-vectors.json', import.meta.url)
const DERIVE_TS = new URL('../../src/broker/policy/derive.ts', import.meta.url)
// ADR-0033's own frozen table -- a SECOND, independent construction over
// the same seed (secret-seal.ts's HKDF, no scalar reduction), checked the
// same way and by the same independence rules as the derive.ts table
// above.
const SECRETS_TABLE = new URL('../../src/broker/policy/secrets-vectors.json', import.meta.url)
const SECRET_SEAL_TS = new URL('../../src/broker/policy/secret-seal.ts', import.meta.url)

/**
 * Coverage floor. Every row of the table is checked below, but "every row" is
 * vacuously true of an empty table -- an earlier version of this script printed
 * a cheerful success line and exited 0 after verifying nothing. These minimums
 * make deleting coverage as loud as changing it. Raise them when rows are
 * added; never lower them.
 */
const MINIMUM = {
  /** Distinct (label, scope, curve) tuples, not rows. */
  vectors: 7,
  publicKeys: 3,
  /** Both labels ('app', 'identity') and both curves must stay represented. */
  labels: 2,
  curves: 2,
  /**
   * Rows whose scope has a UTF-8 byte length different from its JS code-unit
   * length. Without at least two, substituting `value.length` for the byte
   * length in the info encoding passes the whole table while changing the key
   * for every non-ASCII scope. That mutation is why these rows exist.
   */
  multiByteScopes: 2
}

/** salt = "orivon-kdf-v1" (ADR-0010: the version tag rides in the salt). */
const KDF_SALT = Buffer.from('orivon-kdf-v1', 'utf8')

/** L = 48 bytes = 384 bits, reduced into [1, n-1]. */
const OKM_BYTES = 48

const CURVE_ORDER = {
  secp256k1: 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n,
  'P-256': 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
}

/**
 * Published group orders in decimal, from SEC 2 v2 and FIPS 186-4 D.1.2.3.
 * Checking the hex constants against a differently-encoded published value
 * catches a transcription slip that re-reading the hex would not.
 */
const PUBLISHED_ORDER_DECIMAL = {
  secp256k1: '115792089237316195423570985008687907852837564279074904382605163141518161494337',
  'P-256': '115792089210356248762697446949407573529996955224135760342422259061068512044369'
}

/** LP(s) = uint32be(utf8ByteLength(s)) || utf8(s). BYTE length, not code units. */
function encodeField(value) {
  const bytes = Buffer.from(value, 'utf8')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(bytes.length)
  return Buffer.concat([length, bytes])
}

function derivePrivateScalar({ seed, label, scope, curve }) {
  const info = Buffer.concat([encodeField(label), encodeField(scope), encodeField(curve)])
  const okm = Buffer.from(hkdfSync('sha256', seed, KDF_SALT, info, OKM_BYTES))
  const reduced = (BigInt('0x' + okm.toString('hex')) % (CURVE_ORDER[curve] - 1n)) + 1n
  return reduced.toString(16).padStart(64, '0')
}

/**
 * P-256 point derivation via node:crypto rather than WebCrypto: build the
 * RFC 5915 ECPrivateKey with the OPTIONAL public key omitted and let OpenSSL
 * multiply the generator on import. Same trick as derive.ts, different engine.
 */
const PKCS8_P256_PREFIX = Buffer.from(
  '3041020100301306072a8648ce3d020106082a8648ce3d030107042730250201010420',
  'hex'
)

function derivePublicKey(request) {
  const scalar = Buffer.from(derivePrivateScalar(request), 'hex')
  const der = Buffer.concat([PKCS8_P256_PREFIX, scalar])
  const priv = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
  // The last 65 bytes of the SPKI encoding are the uncompressed SEC1 point.
  return createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(-65).toString('hex')
}

/** ADR-0033's minimum floor: distinct origins, never lowered, same reasoning as MINIMUM above. */
const SECRETS_MINIMUM = { vectors: 4 }

/** salt = "orivon-secrets-v1", the whole reason this is a SEPARATE table
 * from derive-vectors.json's 'orivon-kdf-v1' rather than a shared one. */
const SECRETS_SALT = Buffer.from('orivon-secrets-v1', 'utf8')
const SECRETS_KEY_BYTES = 32

function deriveSecretKey(seed, origin) {
  const info = Buffer.concat([encodeField('secrets'), encodeField(origin)])
  return Buffer.from(hkdfSync('sha256', seed, SECRETS_SALT, info, SECRETS_KEY_BYTES)).toString('hex')
}

/**
 * The same shape as `main()`'s own derive-vectors.json checks, over the
 * separate secrets-vectors.json table -- kept as its own function rather
 * than folded into `main()`'s body, which is already the busiest function
 * here.
 */
function checkSecretsVectors() {
  const table = JSON.parse(readFileSync(SECRETS_TABLE, 'utf8'))
  const seed = Buffer.from(table.seed, 'hex')
  const failures = []

  const origins = new Set(table.vectors.map((v) => v.origin))
  if (origins.size !== table.vectors.length) {
    failures.push(`the secrets table has ${table.vectors.length} rows but only ${origins.size} distinct origins`)
  }
  if (origins.size < SECRETS_MINIMUM.vectors) {
    failures.push(`the secrets table has ${origins.size} distinct origins, below the floor of ${SECRETS_MINIMUM.vectors}`)
  }

  // The salt text itself, read from the SOURCE rather than duplicated only
  // in this script -- the same "check the implementation's own constant"
  // rule main()'s CURVE_ORDER check applies to derive.ts, applied here to
  // secret-seal.ts's salt string.
  const sealSource = readFileSync(SECRET_SEAL_TS, 'utf8')
  const saltHits = [...sealSource.matchAll(/orivon-secrets-v1/g)]
  if (saltHits.length === 0) {
    failures.push("secret-seal.ts does not contain the literal salt string 'orivon-secrets-v1'")
  }

  for (const vector of table.vectors) {
    const key = deriveSecretKey(seed, vector.origin)
    if (key !== vector.key) {
      failures.push(`origin ${JSON.stringify(vector.origin)}\n    key expected   ${vector.key}\n    key recomputed ${key}`)
    }
  }

  return { failures, count: origins.size }
}

/**
 * The modules that must exist in scripts/guards/vectors/, each with the fewest rows it must verify. APPEND-ONLY: deleting
 * or renaming a module is deleted coverage, and a glob alone would not notice. A module's own `MINIMUM` also
 * applies; the higher of the two is the floor.
 */
/** @type {ReadonlyArray<readonly [string, number]>} */
export const REQUIRED_MODULES = [
  ['key-vectors.mjs', 90],
  ['nostr-vectors.mjs', 141],
  ['eth-vectors.mjs', 32],
  ['btc-vectors.mjs', 61],
  ['bolt11-vectors.mjs', 55]
]

const VECTORS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'vectors')
const MODULE_NAME = /-vectors\.mjs$/
const STATIC_IMPORT = /(?:^|;)\s*(?:import|export)\b[^'"`;]*?\bfrom\s*(['"])([^'"\n]+)\1/gm
const BARE_IMPORT = /(?:^|;)\s*import\s*(['"])([^'"\n]+)\1/gm
const DYNAMIC_IMPORT = /\bimport\s*\(\s*(?:(['"`])([^'"`\n]*)\1)?/g
const REQUIRE = /\b(?:require\s*\(|createRequire)/

/**
 * Why a vector file is not an independent check, as one message per problem. A module may import `node:*` and
 * files of its own folder, which are scanned in turn: a package or a file of `src/` would run (Node strips types)
 * and turn the check into the code checking itself. Like the /policy/ tripwire this reads the text, so it stops
 * the accidental import and not a determined one.
 */
function importProblems (dir, name, seen = new Set()) {
  const file = join(dir, name)
  if (seen.has(file)) return []
  seen.add(file)
  const source = readFileSync(file, 'utf8')
  const problems = []
  if (REQUIRE.test(source)) problems.push(`${name}: uses require or createRequire, which loads code this scan cannot follow, so it is no longer an independent check`)
  for (const match of source.matchAll(DYNAMIC_IMPORT)) {
    if (match[2] === undefined) problems.push(`${name}: imports a computed name, so it is no longer an independent check`)
  }
  const specifiers = [...source.matchAll(STATIC_IMPORT), ...source.matchAll(BARE_IMPORT), ...source.matchAll(DYNAMIC_IMPORT)]
    .map((match) => match[2]).filter((specifier) => specifier !== undefined)
  for (const specifier of new Set(specifiers)) {
    if (specifier.startsWith('node:')) continue
    const target = resolve(dirname(file), specifier)
    if (!specifier.startsWith('./') || !target.startsWith(dir + sep)) {
      problems.push(`${name}: imports '${specifier}', so it is no longer an independent check (only node:* and files of scripts/guards/vectors/)`)
    } else if (!existsSync(target)) {
      problems.push(`${name}: imports '${specifier}', which is not a file of scripts/guards/vectors/`)
    } else if (/\.m?js$/.test(target)) {
      problems.push(...importProblems(dir, relative(dir, target), seen))
    } else if (!/\.json$/.test(target)) {
      problems.push(`${name}: imports '${specifier}', which this scan cannot read`)
    }
  }
  return problems
}

/**
 * Runs every `*-vectors.mjs` of `dir`. A module exports `MINIMUM` (the rows it must verify) and `verify()`, which
 * returns `{ failures, rows, summary }`. `required` is the list a module can be missed from.
 * @param {{ dir?: string, required?: ReadonlyArray<readonly [string, number]> }} [options]
 * @returns {Promise<{ failures: string[], lines: string[] }>}
 */
export async function checkVectorModules ({ dir = VECTORS_DIR, required = REQUIRED_MODULES } = {}) {
  const failures = []
  const lines = []
  const present = existsSync(dir) ? readdirSync(dir).filter((name) => MODULE_NAME.test(name)).sort() : []
  const floors = new Map(required)
  for (const [name] of required) {
    if (!MODULE_NAME.test(name)) failures.push(`${name}: a required module's name must end in -vectors.mjs`)
    else if (!present.includes(name)) failures.push(`${name}: required module missing from scripts/guards/vectors/ (deleted or renamed?); deleting a table's checker is deleted coverage`)
  }
  for (const name of present) {
    const problems = importProblems(dir, name)
    failures.push(...problems)
    if (problems.length > 0) continue
    let module
    try {
      module = await import(pathToFileURL(join(dir, name)).href)
    } catch (error) {
      failures.push(`${name}: could not be loaded: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    if (typeof module.verify !== 'function') { failures.push(`${name}: exports no verify() function`); continue }
    if (!Number.isInteger(module.MINIMUM) || module.MINIMUM < 1) { failures.push(`${name}: exports no MINIMUM (the rows it must verify, at least 1)`); continue }
    let result
    try {
      result = await module.verify()
    } catch (error) {
      failures.push(`${name}: verify() threw: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    failures.push(...result.failures.map((failure) => `${name}: ${failure}`))
    const floor = Math.max(module.MINIMUM, floors.get(name) ?? 0)
    if (!(result.rows >= floor)) failures.push(`${name}: verified ${String(result.rows)} rows, below the floor of ${String(floor)}. Rows are never removed`)
    else lines.push(`${name}: ${String(result.rows)} rows${result.summary ? `, ${result.summary}` : ''}`)
  }
  return { failures, lines }
}

async function main() {
  const table = JSON.parse(readFileSync(TABLE, 'utf8'))
  const seed = Buffer.from(table.seed, 'hex')
  const failures = []

  // Count DISTINCT tuples, not rows. Counting rows lets five frozen tuples be
  // replaced by duplicates of the remaining two with every check still green --
  // confirmed, before this line existed.
  const tuples = new Set(
    table.vectors.map((v) => JSON.stringify([v.label, v.scope, v.curve]))
  )
  if (tuples.size !== table.vectors.length) {
    failures.push(
      `the table has ${table.vectors.length} rows but only ${tuples.size} distinct ` +
        '(label, scope, curve) tuples. A duplicated row is deleted coverage wearing a disguise.'
    )
  }
  if (tuples.size < MINIMUM.vectors) {
    failures.push(
      `the table has ${tuples.size} distinct tuples, below the floor of ${MINIMUM.vectors}. ` +
        'Rows are never removed -- see the header of derive.test.ts.'
    )
  }
  for (const [field, floor] of [
    ['label', MINIMUM.labels],
    ['curve', MINIMUM.curves]
  ]) {
    const distinct = new Set(table.vectors.map((v) => v[field])).size
    if (distinct < floor) {
      failures.push(
        `the table covers ${distinct} distinct ${field}s, below the floor of ${floor}. ` +
          'Both labels and both curves must stay pinned.'
      )
    }
  }
  const points = table.vectors.filter((v) => v.publicKey !== undefined).length
  if (points < MINIMUM.publicKeys) {
    failures.push(
      `${points} rows carry a publicKey, below the floor of ${MINIMUM.publicKeys}. ` +
        'A row keeps its point: the scalar alone does not pin the bytes an app receives.'
    )
  }
  const multiByte = table.vectors.filter(
    (v) => Buffer.byteLength(v.scope, 'utf8') !== v.scope.length
  ).length
  if (multiByte < MINIMUM.multiByteScopes) {
    failures.push(
      `${multiByte} rows have a multi-byte scope, below the floor of ` +
        `${MINIMUM.multiByteScopes}. An all-ASCII table cannot tell a UTF-8 byte length ` +
        'from a code-unit length.'
    )
  }

  // Check the constants THIS script uses against the published decimals...
  for (const [curve, decimal] of Object.entries(PUBLISHED_ORDER_DECIMAL)) {
    if (CURVE_ORDER[curve] !== BigInt(decimal)) {
      failures.push(`curve order for ${curve} does not match the published value`)
    }
  }

  // ...and then check derive.ts's OWN constants against them too, by reading
  // the source text. Comparing only this file's copy would verify a duplicate
  // and prove nothing about the implementation -- which is exactly what an
  // earlier version did while a comment in derive.ts claimed otherwise.
  // Reading the text rather than importing the module keeps the two
  // implementations independent.
  const deriveSource = readFileSync(DERIVE_TS, 'utf8')
  for (const [curve, decimal] of Object.entries(PUBLISHED_ORDER_DECIMAL)) {
    const key = curve === 'P-256' ? "'P-256'" : curve
    // Global, and require EXACTLY ONE hit. `.exec` returns the first match
    // anywhere in the file including comments, so a correct-looking decoy in a
    // comment above a corrupted constant would satisfy this check -- confirmed,
    // before this was made global.
    const hits = [...deriveSource.matchAll(new RegExp(`${key}:\\s*(0x[0-9a-fA-F]+)n`, 'g'))]
    if (hits.length !== 1) {
      failures.push(
        `expected exactly one ${curve} order constant in derive.ts, found ${hits.length}. ` +
          'A second occurrence (even in a comment) makes this check ambiguous.'
      )
      continue
    }
    if (BigInt(hits[0][1]) !== BigInt(decimal)) {
      failures.push(
        `derive.ts's ${curve} order does not match the published value\n` +
          `    derive.ts  ${hits[0][1]}\n    published  0x${BigInt(decimal).toString(16)}`
      )
    }
  }

  for (const vector of table.vectors) {
    const request = {
      seed,
      label: vector.label,
      scope: vector.scope,
      curve: vector.curve
    }
    const where = `${vector.curve} ${vector.label}/${JSON.stringify(vector.scope)}`

    const scalar = derivePrivateScalar(request)
    if (scalar !== vector.scalar) {
      failures.push(`${where}\n    scalar expected ${vector.scalar}\n           recomputed ${scalar}`)
    }

    if (vector.publicKey !== undefined) {
      const publicKey = derivePublicKey(request)
      if (publicKey !== vector.publicKey) {
        failures.push(
          `${where}\n    publicKey expected ${vector.publicKey}\n              recomputed ${publicKey}`
        )
      }
    }
  }

  // Independence tripwire: this file must not execute any src/broker/policy/
  // module. Widened 2026-08-27 from matching derive.ts by name to matching the
  // whole directory: derive.ts is about to be split into derive.ts plus
  // derive-encoding.ts/derive-p256.ts, and a name-specific regex would stop
  // matching the moment encodeField lives in a sibling file -- silently
  // reopening exactly the hole this check exists to close. It catches a
  // static or dynamic import, which is the form someone would reach for by
  // accident or convenience. It is NOT a sandbox -- createRequire, an odd path
  // spelling or importing the built output all evade it, and are meant to be
  // caught in review instead. Reading derive.ts as TEXT above is fine and
  // deliberate: it checks a constant without running the code.
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  if (/(?:from|import\s*\()\s*['"][^'"]*\/policy\/[^'"]*['"]/.test(self)) {
    failures.push('vectors.mjs imports from src/broker/policy/, so it is no longer an independent check')
  }

  const secrets = checkSecretsVectors()
  failures.push(...secrets.failures)

  const modules = await checkVectorModules()
  failures.push(...modules.failures)

  if (failures.length > 0) {
    console.error('Golden vectors do NOT match the independent reference implementation:\n')
    for (const failure of failures) console.error(`  ${failure}\n`)
    console.error(
      'A mismatch means a frozen derivation changed, or this reference drifted from its ADR.\n' +
        'Do NOT edit either vector table to make this pass. See the header of\n' +
        'derive.test.ts / secret-seal.test.ts and ADR-0010 / ADR-0033.'
    )
    process.exit(1)
  }

  console.log(
    `Golden vectors match an independent node:crypto implementation: ` +
      `${table.vectors.length} scalars, ${points} public keys, ` +
      `${multiByte} multi-byte scopes, 2 curve orders (checked in derive.ts too); ` +
      `${secrets.count} secrets keys (checked in secret-seal.ts too).`
  )
  for (const line of modules.lines) console.log(line)
}

if (isInvokedDirectly(import.meta.url)) await main()
