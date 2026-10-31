// The page that tells the person what leaves their computer names the Swarm node and the revocation list, the same as it names the others.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (file: string): string => readFileSync(join(import.meta.dirname, '../../../../docs/privacy', file), 'utf8')

describe('the outbound-requests inventory and the notice', () => {
  const inventory = read('outbound-requests.md')
  const rows = inventory.split('\n').filter((line) => /^\| \d+a? \|/.test(line))

  it('has a row for the Swarm node, with the code that asks it and the switch that stops it', () => {
    const row = rows.find((line) => line.startsWith('| 21 | Swarm node |'))
    expect(row).toBeDefined()
    for (const part of ['reveals site', 'SWARM_0_1', 'web3.swarmNode', 'src/protocols/verifier-host/code-reads.ts', 'src/main/verifier/swarm-node-subsystem.ts']) expect(row, part).toContain(part)
  })

  it('does not say that a Swarm address or a site\'s Swarm read sends no request', () => {
    expect(inventory).not.toMatch(/Swarm[^|]*sends no request/s)
    expect(inventory).not.toContain('configures no Swarm endpoint')
  })

  it('has the notice list the same flow', () => {
    expect(read('notice.md')).toMatch(/\| Fetch the content of a `bzz:\/\/` address[^|]*\| Swarm peers, through the Swarm node/)
  })

  it('has a row for the revocation list, with the code that asks it, and the notice lists the same flow', () => {
    const row = rows.find((line) => line.startsWith('| 22 | Revocation list |'))
    expect(row).toBeDefined()
    for (const part of ['revocations.orivonstack.eth', 'private window never asks', 'src/main/integrations/revocation-feed.ts', 'src/main/integrations/revocation-subsystem.ts']) expect(row, part).toContain(part)
    expect(read('notice.md')).toMatch(/\| Check which integrations Orivon has turned off \|/)
    expect(read('notice.it.md')).toMatch(/\| Controllare quali integrazioni Orivon ha disattivato \|/)
  })
})
