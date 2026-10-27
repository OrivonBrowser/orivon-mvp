// A DNS-over-HTTPS responder (application/dns-json) for the specs that need a DNS name with several TXT answers, an apex
// that answers or fails, and a log of what was asked. The gateway fixture in test/apps/ipfs-gateway answers one DNSLink per
// name and cannot be edited by a web3 spec (test/apps selects every area), so a spec that needs more points ORIVON_TEST_DOH here.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

/** A name's TXT values (each answered as one record), or the DNS status it answers instead (2 is SERVFAIL). */
export type DohAnswer = readonly string[] | { readonly status: number }

export interface DohResponder {
  /** `http://127.0.0.1:<port>/dns-query`, the value of ORIVON_TEST_DOH. */
  readonly url: string
  /** Every query received, as `<TYPE> <lowercase name>`, in order. */
  readonly queries: string[]
  readonly close: () => Promise<void>
}

const TXT = 16

/** Names not listed are answered with no records and a success status. */
export async function startDohResponder (answers: Readonly<Record<string, DohAnswer>>): Promise<DohResponder> {
  const queries: string[] = []
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== '/dns-query') {
      res.writeHead(404).end()
      return
    }
    const name = (url.searchParams.get('name') ?? '').toLowerCase()
    const type = url.searchParams.get('type') ?? ''
    queries.push(`${type} ${name}`)
    const answer = answers[name]
    const body = answer === undefined
      ? { Status: 0 }
      : 'status' in answer
        ? { Status: answer.status }
        : { Status: 0, Answer: answer.map((value) => ({ name, type: TXT, TTL: 60, data: `"${value}"` })) }
    res.writeHead(200, { 'content-type': 'application/dns-json' }).end(JSON.stringify(type === 'TXT' ? body : { Status: 0 }))
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${String(port)}/dns-query`,
    queries,
    close: async () => {
      const closed = new Promise<void>((resolve) => { server.close(() => { resolve() }) })
      server.closeAllConnections()
      await closed
    }
  }
}
