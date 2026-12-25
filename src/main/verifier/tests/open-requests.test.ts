import { describe, expect, it } from 'vitest'
import { OpenRequests } from '../open-requests.js'

describe('the requests still being answered', () => {
  it('counts a request from when its answer starts until it ends', () => {
    const open = new OpenRequests()
    expect(open.any()).toBe(false)
    open.started('default', 1)
    open.started('default', 2)
    open.ended('default', 1)
    expect(open.any()).toBe(true)
    open.ended('default', 2)
    expect(open.any()).toBe(false)
  })

  it('counts a request once however often it is told, and keeps each session apart', () => {
    const open = new OpenRequests()
    open.started('a', 1)
    open.started('a', 1)
    open.started('b', 1)
    open.ended('a', 1)
    expect(open.any()).toBe(true)
    open.ended('b', 1)
    open.ended('b', 9)
    expect(open.any()).toBe(false)
  })
})
