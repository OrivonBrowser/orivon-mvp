// Bundled against the shim by ./e2e-app-node-dns-records.test.ts into the fixture app's page script: a Node program
// that asks `dns` for records and never names a server.
import * as dns from 'dns'

type Call = 'resolveMx' | 'resolveTxt' | 'resolveSrv' | 'reverse'

/** What a call answered, or the error it failed with as a Node program tells one from another. */
async function ask (call: Call, name: string): Promise<unknown> {
  try {
    return await (dns.promises[call] as (hostname: string) => Promise<unknown>)(name)
  } catch (error) {
    const { code, syscall, hostname } = error as { code?: string, syscall?: string, hostname?: string }
    return { code, syscall, hostname }
  }
}

;(window as unknown as { probe: unknown }).probe = {
  ask,
  servers: () => dns.getServers(),
  callback: async (name: string) => await new Promise((resolve) => { dns.resolveMx(name, (error, records) => { resolve(error === null ? records : { code: error.code }) }) })
}
