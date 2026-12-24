import { describe, expect, it } from 'vitest'
import { describeCapabilityGrant } from '../grant-prompt-render.js'
import { summaryAtLevel } from '../grant-level.js'

const MIB = 1024 * 1024

describe('the words for a resources grant', () => {
  it('names only what the grant holds, as a warning', () => {
    expect(describeCapabilityGrant('resources', ['openFiles:200000', 'threads:1000'])).toEqual({
      warning: true,
      message: '⚠ Use a lot of this computer: up to 200,000 open files and 1,000 threads at once',
      explanation: 'This can slow down or stop other programs.'
    })
  })

  it('names all four, and never a smaller size than asked for', () => {
    expect(describeCapabilityGrant('resources', ['openFiles:100001', 'programs:65', 'threads:513', `sharedMemoryBytes:${String(1024 * MIB + 1)}`]).message)
      .toBe('⚠ Use a lot of this computer: up to 100,001 open files, 65 programs, 513 threads and 1.1 GB of shared memory at once')
    expect(describeCapabilityGrant('resources', [`sharedMemoryBytes:${String(512 * MIB)}`]).message).toContain('512 MB of shared memory')
  })

  it('still warns when no string is understood', () => {
    expect(describeCapabilityGrant('resources', ['nonsense'])).toMatchObject({ warning: true, message: '⚠ Use a lot of this computer' })
  })

  it('loses the warning marks at level 4, as every breadth warning does', () => {
    expect(summaryAtLevel(describeCapabilityGrant('resources', ['threads:1000']), 4).message).toBe('Use a lot of this computer: up to 1,000 threads at once')
  })
})
