import { describe, expect, it, vi } from 'vitest'
import { createGatewayTable } from '../gateway-table.js'

describe('the table of gateways in force', () => {
  it('starts empty and holds what it is given, in order', () => {
    const table = createGatewayTable()
    expect(table.list()).toEqual([])
    table.set([{ host: 'a.example', namespace: '.one' }, { host: 'b.example', namespace: '.two' }])
    expect(table.list().map((gateway) => gateway.host)).toEqual(['a.example', 'b.example'])
  })

  it('holds a host once: when two entries name it, the first stays', () => {
    const table = createGatewayTable()
    table.set([{ host: 'a.example', namespace: '.one' }, { host: 'a.example', namespace: '.two' }])
    expect(table.list()).toEqual([{ host: 'a.example', namespace: '.one' }])
  })

  it('answers the first gateway in force for a namespace, and none for a namespace with none', () => {
    const table = createGatewayTable()
    table.set([{ host: 'a.example', namespace: '.one' }, { host: 'b.example', namespace: '.one' }])
    expect(table.firstFor('.one')?.host).toBe('a.example')
    expect(table.firstFor('.two')).toBeUndefined()
  })

  it('tells its listeners only when the list differs, and stops telling one that was removed', () => {
    const table = createGatewayTable()
    const heard = vi.fn()
    const stop = table.onChange(heard)
    table.set([{ host: 'a.example', namespace: '.one' }])
    table.set([{ host: 'a.example', namespace: '.one' }])
    expect(heard).toHaveBeenCalledTimes(1)
    table.set([])
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
    table.set([{ host: 'b.example', namespace: '.one' }])
    expect(heard).toHaveBeenCalledTimes(2)
  })
})
