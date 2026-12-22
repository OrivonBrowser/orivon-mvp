import { describe, expect, it } from 'vitest'
import { FAILURE_ENDS, NO_FAILURES, NO_TASKS } from '../bounds.js'
import { parseUsage, usageValue } from '../usage-cookie.js'
import type { BuildCounts } from '../build/counts.js'
import type { CodeCounts } from '../codes/counts.js'
import type { WorkspaceCounts } from '../workspace/store.js'

const tasks = { done: 5, stopped: 2, paused: 1, stepLimit: 1, tokenLimit: 0, failed: 1, running: 0, steps: 40, tokens: 9000 }

describe('the counts the hidden page leaves for a bug report', () => {
  it('are written as numbers only, in a fixed order, so a report can say them and never anything else', () => {
    expect(usageValue({ conversations: 3, bytes: 2048, tasks })).toBe('3:2048:5,2,1,1,0,1,0,40,9000')
    expect(usageValue({ conversations: 0, bytes: 0, tasks: NO_TASKS })).toBe('0:0:0,0,0,0,0,0,0,0,0')
  })

  it('are read back as they were written', () => {
    expect(parseUsage(usageValue({ conversations: 3, bytes: 2048, tasks }))).toEqual({ conversations: 3, bytes: 2048, tasks })
    expect(parseUsage(usageValue({ conversations: 0, bytes: 0, tasks: NO_TASKS }))).toEqual({ conversations: 0, bytes: 0, tasks: NO_TASKS })
  })

  it('are read from the form with no tasks, which carries none', () => {
    expect(parseUsage('3:2048')).toEqual({ conversations: 3, bytes: 2048 })
  })

  it('are read from nothing else: a value with the wrong number of fields or a word in it is no counts', () => {
    for (const value of ['3:2048:1,2,3', '3:2048:1,2,3,4,5,6,7,8,9,10', '3:2048:a,b,c,d,e,f,g,h,i', '3:2048:what is my balance', '3:2048:1,2,3,4,5,6,7,8,-9', '3:2048:1,2,3,4,5,6,7,8,9:1']) expect(parseUsage(value), value).toBeNull()
  })
})

const workspace: WorkspaceCounts = {
  files: 4, bytes: 5120, checkpoints: 3, restores: 1,
  calls: { list_files: { ok: 2, error: 0 }, read_file: { ok: 5, error: 1 }, write_file: { ok: 6, error: 2 }, edit_file: { ok: 3, error: 4 }, search_files: { ok: 7, error: 8 } }
}

describe('the counts of the workspace in the same cookie', () => {
  it('follow the tasks, in a fixed order: what it holds, then each tool in the order of the tools by calls that worked and calls that failed', () => {
    expect(usageValue({ conversations: 3, bytes: 2048, tasks, workspace })).toBe('3:2048:5,2,1,1,0,1,0,40,9000:4,5120,3,1,2,0,5,1,6,2,3,4,7,8')
  })

  it('are read back as they were written, and absent from a cookie written without them', () => {
    expect(parseUsage(usageValue({ conversations: 3, bytes: 2048, tasks, workspace }))).toEqual({ conversations: 3, bytes: 2048, tasks, workspace })
    expect(parseUsage(usageValue({ conversations: 3, bytes: 2048, tasks }))).toEqual({ conversations: 3, bytes: 2048, tasks })
  })

  it('are read from nothing else: the wrong number of fields, a word, a sign or a workspace with no tasks is no counts', () => {
    const good = '3:2048:5,2,1,1,0,1,0,40,9000:4,5120,3,1,2,0,5,1,6,2,3,4,7,8'
    expect(parseUsage(good)).not.toBeNull()
    for (const value of [
      '3:2048:5,2,1,1,0,1,0,40,9000:4,5120,3,1,2,0,5,1,6,2,3,4,7',
      '3:2048:5,2,1,1,0,1,0,40,9000:4,5120,3,1,2,0,5,1,6,2,3,4,7,8,9',
      '3:2048:5,2,1,1,0,1,0,40,9000:4,5120,3,1,2,0,5,1,6,2,3,4,7,x',
      '3:2048:5,2,1,1,0,1,0,40,9000:4,5120,3,1,2,0,5,1,6,2,3,4,7,-8',
      '3:2048:5,2,1,1,0,1,0,40,9000:the plan.html',
      `${good}:1`,
      `${good}\n`,
      '3:2048:4,5120,3,1,2,0,5,1,6,2,3,4,7,8'
    ]) expect(parseUsage(value), value).toBeNull()
  })
})

const builds: BuildCounts = {
  endings: { ok: 7, import: 2, source: 3, check: 0, time: 1, files: 0, bytes: 4, refused: 5, failed: 6 },
  templates: { static: 8, app: 9 }
}

describe('the counts of the builds in the same cookie', () => {
  const head = '3:2048:5,2,1,1,0,1,0,40,9000:4,5120,3,1,2,0,5,1,6,2,3,4,7,8'

  it('follow the workspace: each way a build ended in the order of the endings, then each template in the order of the templates', () => {
    expect(usageValue({ conversations: 3, bytes: 2048, tasks, workspace, builds })).toBe(`${head}:7,2,3,0,1,0,4,5,6,8,9`)
  })

  it('are read back as they were written, and absent from a cookie written without them', () => {
    expect(parseUsage(usageValue({ conversations: 3, bytes: 2048, tasks, workspace, builds }))).toEqual({ conversations: 3, bytes: 2048, tasks, workspace, builds })
    expect(parseUsage(head)).toEqual({ conversations: 3, bytes: 2048, tasks, workspace })
  })

  it('are left out when the workspace is, because they are counted in it', () => {
    expect(usageValue({ conversations: 3, bytes: 2048, tasks, builds })).toBe('3:2048:5,2,1,1,0,1,0,40,9000')
  })

  it('are read from nothing else: too few or too many numbers, a word, a sign, or a trailing line is no counts', () => {
    for (const value of [`${head}:7,2,3,0,1,0,4,5,6,8`, `${head}:7,2,3,0,1,0,4,5,6,8,9,1`, `${head}:7,2,3,0,1,0,4,5,6,8,x`, `${head}:7,2,3,0,1,0,4,5,6,8,-9`, `${head}:7,2,3,0,1,0,4,5,6,8,9\n`, `${head}:main.jsx`]) {
      expect(parseUsage(value), value).toBeNull()
    }
  })
})

const codes: CodeCounts = {
  calls: {
    WEB_FETCH_0_1: { ok: 1, invalid: 2, denied: 3, failed: 4, declined: 21 },
    NAMES_0_2: { ok: 5, invalid: 0, denied: 0, failed: 0, declined: 22 },
    IPFS_0_2: { ok: 6, invalid: 7, denied: 8, failed: 9, declined: 23 },
    SWARM_0_4: { ok: 0, invalid: 0, denied: 1, failed: 0, declined: 24 }
  },
  plans: { allowed: 10, declined: 11, failed: 12 }
}

describe('the counts of the calls of codes in the same cookie', () => {
  const head = '3:2048:5,2,1,1,0,1,0,40,9000:4,5120,3,1,2,0,5,1,6,2,3,4,7,8:7,2,3,0,1,0,4,5,6,8,9'
  const full = `${head}:1,2,3,4,21,5,0,0,0,22,6,7,8,9,23,0,0,1,0,24,10,11,12`

  it('follow the builds, in a fixed order: each code in the order of its tools by its calls that ended in each way (ok, invalid, denied, failed, declined), then the plans', () => {
    expect(usageValue({ conversations: 3, bytes: 2048, tasks, workspace, builds, codes })).toBe(full)
  })

  it('are read back as they were written, and absent from a cookie written without them', () => {
    expect(parseUsage(full)).toEqual({ conversations: 3, bytes: 2048, tasks, workspace, builds, codes })
    expect(parseUsage(head)).toEqual({ conversations: 3, bytes: 2048, tasks, workspace, builds })
  })

  it('are written only beside the builds\' counts, which are written only beside the workspace\'s', () => {
    expect(usageValue({ conversations: 3, bytes: 2048, tasks, workspace, codes })).toBe('3:2048:5,2,1,1,0,1,0,40,9000:4,5120,3,1,2,0,5,1,6,2,3,4,7,8')
    expect(usageValue({ conversations: 3, bytes: 2048, tasks, codes })).toBe('3:2048:5,2,1,1,0,1,0,40,9000')
  })

  it('are read from nothing else: the wrong number of fields, a word or a sign is no counts', () => {
    for (const value of [`${full},1`, full.slice(0, -3), `${full.slice(0, -2)}x`, `${full.slice(0, -2)}-12`, `${full}:1`]) expect(parseUsage(value), value).toBeNull()
  })
})

describe('the failed tasks by how they ended', () => {
  const failures = { ...NO_FAILURES, budget: 2, limit: 1, timeout: 3 }
  const withFailures = { ...tasks, failures }
  const everything = { conversations: 3, bytes: 2048, tasks: withFailures, workspace, builds, codes }

  it('follow the counts of the codes, one number for each ending in the order of FAILURE_ENDS', () => {
    const value = usageValue(everything)
    const last = value.split(':').at(-1) ?? ''
    expect(last.split(',')).toHaveLength(FAILURE_ENDS.length)
    expect(last.split(',').map(Number)).toEqual(FAILURE_ENDS.map((end) => failures[end]))
    expect(value.startsWith(usageValue({ ...everything, tasks }))).toBe(true)
  })

  it('are read back as they were written, beside the other counts', () => {
    expect(parseUsage(usageValue(everything))).toEqual(everything)
  })

  it('are absent from a cookie written without them, which is read as it was', () => {
    expect(parseUsage(usageValue({ ...everything, tasks }))).toEqual({ ...everything, tasks })
  })

  it('are read from nothing else: the wrong number of fields or a word in them is no counts', () => {
    const value = usageValue(everything)
    const head = value.split(':').slice(0, -1).join(':')
    for (const wrong of [`${head}:1,2`, `${head}:${FAILURE_ENDS.map(() => 'x').join(',')}`, `${head}:${[...FAILURE_ENDS, 'extra'].map(() => '1').join(',')}`]) expect(parseUsage(wrong), wrong).toBeNull()
  })
})
