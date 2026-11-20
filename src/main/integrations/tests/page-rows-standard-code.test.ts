import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { standardId } from '../builtins/standards.js'
import { pageList } from '../page-rows.js'
import { OTHER_ORIGIN, builtIn, installed, seeded } from './support.js'

const OWN: Integration = { type: 'standard', id: 'tick', name: 'Tick', code: 'TICK_0_1', module: 'standards/tick-0-1.json', hash: 'a'.repeat(64) } as Integration

describe('the code a standard row carries to the page', () => {
  const list = pageList(seeded(
    { builtIn: true, id: standardId('ETH_NET_0_1'), type: 'standard', key: 'standard', name: 'Ethereum network', installedAt: 0 },
    installed(OWN, 'standard', OTHER_ORIGIN),
    builtIn('ens', 'name-resolution', '.eth')
  ), [])
  const codeOf = (id: string): string | undefined => list.rows.find((row) => row.id === id)?.code

  it('is the code a built-in standard\'s id names', () => {
    expect(codeOf(standardId('ETH_NET_0_1'))).toBe('ETH_NET_0_1')
  })

  it('is the code an installed standard\'s declaration defines', () => {
    expect(codeOf(`${OTHER_ORIGIN}#tick`)).toBe('TICK_0_1')
  })

  it('is on no row of another type', () => {
    expect(list.rows.find((row) => row.type === 'name-resolution')).not.toHaveProperty('code')
  })
})
