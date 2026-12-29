// A relying party for WebAuthn: serves its page and verifies a registration and a sign-in the way a site does, and keeps what
// each ceremony checked in `log`. The page is addressed as http://localhost:<port>, a secure context with the relying party id
// `localhost`, so it needs no certificate.
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { verifyAssertion, verifyRegistration } from './verify.mjs'

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/rp.js': ['rp.js', 'text/javascript; charset=utf-8']
}

async function readJson (request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return chunks.length === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** @returns {Promise<{ port: number, origin: string, log: Array<Record<string, unknown>>, credentials: Map<string, Record<string, unknown>>, close: () => Promise<void> }>} */
export async function startWebauthnRp () {
  const credentials = new Map()
  const challenges = new Map()
  const log = []
  const expected = { rpId: 'localhost', origin: '', challenge: '' }
  const users = new Map()

  const issue = (kind) => {
    const challenge = randomBytes(32).toString('base64url')
    challenges.set(kind, challenge)
    return challenge
  }

  const routes = {
    async '/register/options' (body) {
      const name = String(body.user ?? 'alice')
      if (!users.has(name)) users.set(name, randomBytes(16).toString('base64url'))
      return {
        challenge: issue('create'),
        rp: { id: expected.rpId, name: 'Fixture relying party' },
        user: { id: users.get(name), name, displayName: name },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        excludeCredentials: [...credentials.values()].filter((entry) => entry.user === name).map((entry) => ({ type: 'public-key', id: entry.id })),
        attestation: 'none'
      }
    },
    async '/register/verify' (body) {
      const outcome = await verifyRegistration(body, { ...expected, challenge: challenges.get('create') })
      if (outcome.ok) credentials.set(outcome.credential.id, { ...outcome.credential, user: String(body.user ?? 'alice') })
      log.push({ ceremony: 'register', ok: outcome.ok, failed: outcome.failed, checks: outcome.checks.map((entry) => entry.name) })
      return { ok: outcome.ok, failed: outcome.failed, checks: outcome.checks }
    },
    async '/login/options' () {
      return { challenge: issue('get'), rpId: expected.rpId, userVerification: 'required', allowCredentials: [] }
    },
    async '/login/verify' (body) {
      const stored = credentials.get(body.id)
      const outcome = await verifyAssertion(body, { ...expected, challenge: challenges.get('get') }, stored)
      if (outcome.ok) stored.signCount = outcome.signCount
      log.push({ ceremony: 'login', ok: outcome.ok, failed: outcome.failed, signCount: outcome.signCount, userHandle: body.response?.userHandle, checks: outcome.checks.map((entry) => entry.name) })
      return { ok: outcome.ok, failed: outcome.failed, checks: outcome.checks, user: stored?.user }
    }
  }

  const server = createServer((request, response) => {
    void (async () => {
      const path = new URL(request.url ?? '/', 'http://localhost').pathname
      if (request.method === 'GET' && FILES[path] !== undefined) {
        const [name, type] = FILES[path]
        response.writeHead(200, { 'content-type': type }).end(await readFile(new URL(name, import.meta.url)))
        return
      }
      if (request.method === 'POST' && routes[path] !== undefined) {
        const answer = await routes[path](await readJson(request))
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
        return
      }
      response.writeHead(404).end('not found')
    })().catch(() => { response.writeHead(500).end('error') })
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = server.address().port
  expected.origin = `http://localhost:${String(port)}`
  return {
    port,
    origin: expected.origin,
    log,
    credentials,
    close: async () => { await new Promise((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}
