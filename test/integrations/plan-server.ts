// The two services of the ChatGPT plan behind one https port, for a spec of the real shell: the sign-in service (`auth.openai.com`) and the Responses
// route (`api.openai.com`), told apart by the host the request names. The spec's resolver maps both names to this port, and the certificate names both.
// Another listener sits on the port the sign-in's redirect names, and counts what connects to it: a sign-in that completes with that count at zero took
// its code from the tab and requested nothing there.
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { createPlanAuth } from './plan-auth-fixture.js'
import type { PlanAuth } from './plan-auth-fixture.js'
import { createResponsesFixture } from './plan-responses-fixture.js'
import type { ResponsesFixture } from './plan-responses-fixture.js'

export const AUTH_HOST = 'auth.openai.com'
export const API_HOST = 'api.openai.com'
/** The port the sign-in's redirect names. */
/** The port the sign-in returns to, which the package listens on while a sign-in is open. */
export const CALLBACK_PORT = 1455

export interface PlanServer {
  readonly port: number
  readonly auth: PlanAuth
  readonly responses: ResponsesFixture
  /** Every request the sign-in service answered, as `METHOD /path`. */
  readonly authRequests: string[]
  close: () => Promise<void>
}

async function readBody (request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = []
  for await (const part of request) parts.push(part as Buffer)
  return Buffer.concat(parts).toString('utf8')
}

export async function startPlanServer (tls: { readonly cert: string, readonly key: string }): Promise<PlanServer> {
  const auth = createPlanAuth()
  const responses = createResponsesFixture()
  const authRequests: string[] = []
  const answer = (request: IncomingMessage, response: ServerResponse): void => {
    void (async () => {
      const body = await readBody(request)
      const host = (request.headers.host ?? '').replace(/:\d+$/, '')
      const method = request.method ?? 'GET'
      const url = `https://${host}${request.url ?? '/'}`
      if (host === AUTH_HOST) {
        authRequests.push(`${method} ${new URL(url).pathname}`)
        const served = auth.handle({ method, url, body })
        response.writeHead(served.status, served.headers)
        response.end(served.body)
        return
      }
      if (host === API_HOST) {
        const headers: Record<string, string> = {}
        for (const [name, value] of Object.entries(request.headers)) if (typeof value === 'string') headers[name] = value
        const served = responses.handle({ method, url, body, headers })
        response.writeHead(served.status, served.headers)
        response.end(served.body)
        return
      }
      response.writeHead(404)
      response.end()
    })()
  }
  const server: Server = createServer(tls, answer)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    auth,
    responses,
    authRequests,
    close: async () => {
      for (const each of [server]) {
        each.closeAllConnections()
        await new Promise<void>((resolve) => { each.close(() => { resolve() }) })
      }
    }
  }
}
