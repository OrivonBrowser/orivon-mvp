import { describe, expect, it } from 'vitest'
import { readDescriptorLimit, type DescriptorLimitSource } from '../descriptor-limit.js'

const PROC = 'Limit                     Soft Limit           Hard Limit           Units\nMax open files            65536                524288               files\n'
const source = (over: Partial<DescriptorLimitSource>): DescriptorLimitSource => ({
  platform: 'linux', procLimits: () => PROC, reportedSoftLimit: () => 10_240, ...over
})

describe('the process\'s limit of open descriptors', () => {
  it('is the soft limit of /proc on Linux and of the report elsewhere', () => {
    expect(readDescriptorLimit(source({}))).toBe(65536)
    expect(readDescriptorLimit(source({ platform: 'darwin' }))).toBe(10_240)
    expect(readDescriptorLimit(source({ platform: 'win32' }))).toBe(8192)
    expect(readDescriptorLimit(source({ platform: 'darwin', reportedSoftLimit: () => 1_048_576 }))).toBe(10_240)
  })

  it('is unknown when it cannot be read', () => {
    expect(readDescriptorLimit(source({ procLimits: () => { throw new Error('no /proc') } }))).toBeUndefined()
    expect(readDescriptorLimit(source({ procLimits: () => 'Max open files            unlimited            unlimited            files\n' }))).toBeUndefined()
    expect(readDescriptorLimit(source({ platform: 'darwin', reportedSoftLimit: () => 'unlimited' }))).toBeUndefined()
  })

  it('reads this machine\'s own', () => {
    expect(readDescriptorLimit()).toBeGreaterThan(0)
  })
})
