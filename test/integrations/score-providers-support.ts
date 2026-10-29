// Web3 Score providers that run on this machine for the specs of several of them at once: each is an installed integration of
// the registry, served over TLS from loopback (Chromium is told to trust the key), and keeps the paths it was asked.
import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { expect } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { declarationHashOf } from '../../src/loader/manifest/integrations.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { bucketFile, bucketOf } from '../web3/score-provider-support.js'

export interface Provider {
  readonly server: Server
  readonly address: string
  /** Every path asked of it, in order. */
  readonly asked: string[]
  /** While set, its description does not exist, so the provider cannot be read. */
  down: boolean
}

/** A provider that names itself `name` and rates each page identifier of `levels` at its level. */
export async function startProvider (tls: { cert: string, key: string }, name: string, levels: Readonly<Record<string, number>>): Promise<Provider> {
  const asked: string[] = []
  const provider: Pick<Provider, 'asked' | 'down'> = { asked, down: false }
  const files = new Map<string, string>([
    ['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name, bucketHexChars: 2 })],
    ...Object.entries(levels).map(([id, level]): [string, string] => [`/score/website/${bucketOf(id)}.json`, bucketFile(id, level)])
  ])
  const server = createServer(tls, (req, res) => {
    const path = req.url ?? ''
    asked.push(path)
    const body = files.get(path)
    if (body === undefined || (provider.down && path === '/score/provider.json')) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return Object.assign(provider, { server, address: `https://127.0.0.1:${String((server.address() as AddressInfo).port)}/score` })
}

/** The profile as the previous session left it: the providers installed, in this order, so the first is the one trusted most. */
export function seedProviders (dir: string, providers: readonly Provider[], names: readonly string[]): void {
  const profile = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  providers.forEach((provider, index) => {
    const declaration: Integration = { type: 'web3-score', id: `provider-${String(index + 1)}`, name: names[index] ?? `Provider ${String(index + 1)}`, address: provider.address }
    const added = profile.install({ builtIn: false, origin: `https://provider-${String(index + 1)}.example`, declaration, declarationHash: declarationHashOf(declaration), key: 'web3-score', installedAt: 10 + index })
    expect(added.ok).toBe(true)
  })
}
