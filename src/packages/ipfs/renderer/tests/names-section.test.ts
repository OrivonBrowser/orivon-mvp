import { describe, expect, it } from 'vitest'
import { names } from '../names-section.js'

describe('the IPFS package page\'s names section', () => {
  it('has a switch and a row for the count', () => {
    expect(names.rows.map((row) => row.id)).toEqual(['ipfs-keep-read-names', 'ipfs-kept-names'])
    expect(names.rows[0]?.control.type).toBe('custom')
    expect(names.rows[1]?.control.type).toBe('info')
  })

  it('says in its words what is kept, what the person pays, and what the older record means', () => {
    const help = names.rows[0]?.help ?? ''
    expect(help).toMatch(/exactly as its publisher signed it/)
    expect(help).toMatch(/every twelve hours/)
    expect(help).toMatch(/never signs a new one/i)
    expect(help).toMatch(/eight names for one site and twenty-four in all/)
    expect(help).toMatch(/older one is what it keeps handing out/)
  })
})
