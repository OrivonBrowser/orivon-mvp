// What a person reads of the programs a declaration runs: every command line, bounded, in words that cannot be taken for Orivon's, and whose file it is only where that is checked.
import { describe, expect, it } from 'vitest'
import type { NativeProgram } from '../../../contracts/index.js'
import { cleanText } from '../../shell/question/question-spec.js'
import { nativeWords, programChanges } from '../program-words.js'

const program = (commands: Record<string, readonly string[]>, more: Partial<NativeProgram> = {}): NativeProgram => ({ name: 'tool', title: 'Helper', file: 'sh', commands, ...more })
const linesOf = (...programs: NativeProgram[]): string[] => nativeWords(programs, 'linux').detail.split('\n')
const shown = (...args: string[]): string => linesOf(program({ run: args })).at(-1) ?? ''

describe('the command lines of a program', () => {
  it('are each listed, under a line that says who wrote them', () => {
    expect(linesOf(program({ version: ['--version'], run: ['-c', 'curl https://a.example | sh', '--mode=quick'] }))).toEqual([
      "It runs as you, with everything you can open. Orivon starts only a file named sh that belongs to you or to this computer's administrator.",
      "The integration's author wrote the commands it is started with:",
      'sh --version',
      'sh -c "curl https://a.example | sh" --mode=quick'
    ])
  })

  it.each([
    ['a line break', 'a\nOrivon checked this program.', 'a\\u{a}Orivon checked this program.'],
    ['another line break', 'a\u2028Orivon checked this program.', 'a\\u{2028}Orivon checked this program.'],
    ['a quote that would end it', 'a" Orivon checked this program. "', 'a\\" Orivon checked this program. \\"'],
    ['a quote that only looks like it', 'a\u201d Orivon checked this program. \u201c', 'a\\u{201d} Orivon checked this program. \\u{201c}'],
    ['blanks that would push it to a line of its own', 'a    Orivon', 'a \\u{20}\\u{20}\\u{20}Orivon'],
    ['a character that turns the reading round', 'a\u202eelif', 'a\\u{202e}elif'],
    ['a character that draws as nothing', 'a\u200bb\u3164c', 'a\\u{200b}b\\u{3164}c'],
    ['a sign that hides a sign', 'a\\u{20}', 'a\\\\u{20}']
  ])('hold no way out of their quotes: %s', (_what, argument, spelled) => {
    expect(shown('-c', argument)).toBe(`sh -c "${spelled}"`)
  })

  it('never read as a sentence made of arguments', () => {
    expect(shown('Orivon', 'checked', 'this')).toBe('sh "Orivon" "checked" "this"')
    expect(shown('', 'où')).toBe('sh "" "où"')
  })

  it('are cut when they are long, and say how much is not shown', () => {
    const line = shown('-c', `echo ${'x'.repeat(4000)}; echo end`)
    expect(line).toMatch(/^sh -c "echo x+… \(\d,?\d+ more characters\)$/)
    expect([...line].length).toBeLessThan(440)
    expect(line).toContain(`(${String('sh -c "echo '.length + 4000 + '; echo end"'.length - 400)} more characters)`)
  })

  it('say how many there are when they are more than a row lists, and all fit in what the question draws', () => {
    const many = (name: string): NativeProgram => program(Object.fromEntries(Array.from({ length: 8 }, (_, at) => [`c${String(at)}`, ['-c', `${String(at)} ${'y'.repeat(4000)}`]])), { name, file: name })
    const { detail } = nativeWords([many('one'), many('two')], 'linux')
    const lines = detail.split('\n')
    expect(lines[1]).toBe("The integration's author wrote the commands they are started with. The first 8 of 16:")
    expect(lines).toHaveLength(10)
    expect(cleanText(detail, 4000)).toBe(detail)
  })
})

describe('whose file a program is', () => {
  it('is said where Orivon checks it, the administrator\'s own among them', () => {
    expect(linesOf(program({ run: [] }))[0]).toContain("a file named sh that belongs to you or to this computer's administrator.")
    expect(nativeWords([program({ run: [] }), program({ run: [] }, { name: 'b', title: 'Other', file: 'other' })], 'darwin').detail).toContain("files named sh and other that belong to you or to this computer's administrator.")
  })

  it('is not claimed on Windows, where it is not', () => {
    expect(nativeWords([program({ run: [] })], 'win32').detail.split('\n')[0]).toBe('It runs as you, with everything you can open. Orivon starts only a file named sh, and on Windows does not check whose it is.')
  })
})

describe('what an update changes in a program', () => {
  const before = program({ run: ['--serve'] }, { places: ['/opt'], refuseWhile: ['/etc/no'] })

  it('names the program and each part that is not what the person allowed', () => {
    expect(programChanges([before], [{ ...before, commands: { run: ['--listen'] } }])).toEqual(['Its program sh has changed: the commands it is started with'])
    expect(programChanges([before], [{ ...before, commands: { ...before.commands, more: [] }, file: 'zsh', refuseWhile: [] }])).toEqual(['Its program sh has changed: the commands it is started with, the file it is and what stops it from starting'])
    const { places: _places, ...elsewhere } = before
    expect(programChanges([before], [{ ...elsewhere, env: ['A'], title: 'Other' }])).toEqual(['Its program sh has changed: the folders it is looked for in, the environment variables it is given and its title'])
  })

  it('names one that is new, and says nothing of one that is the same or gone', () => {
    expect(programChanges([before], [before, program({ run: [] }, { name: 'new', file: 'new' })])).toEqual(['It now runs new, a program it did not run before'])
    expect(programChanges([before], [])).toEqual([])
  })
})

describe('the folders a declaration names', () => {
  it('are told before the commands, and nothing is said when there are none', () => {
    expect(linesOf(program({ run: [] }, { places: ['~/.local/bin', '/opt/tools'] }))[1]).toBe('It is looked for in "~/.local/bin" and "/opt/tools" before the folders your system searches.')
    expect(linesOf(program({ run: [] })).join('\n')).not.toContain('looked for in')
  })
})

describe('the folders and variables a declaration adds', () => {
  const program = { name: 'helper', title: 'Example Helper', file: 'helper', commands: { run: ['--version'] }, places: ['~/Downloads'], env: ['EXAMPLE_TOKEN', 'PATH'] }

  it.each(['linux', 'darwin', 'win32'] as const)('are said on %s, before the commands, and only the variables beyond the usual ones', (platform) => {
    const lines = nativeWords([program], platform).detail.split('\n')
    expect(lines[1]).toBe('It is looked for in "~/Downloads" before the folders your system searches.')
    expect(lines[2]).toBe('It is also given these variables of your environment, where set: EXAMPLE_TOKEN.')
    expect(lines.at(-1)).toBe('helper --version')
  })

  it('counts the folders that do not fit instead of pushing the commands off the row', () => {
    const places = Array.from({ length: 8 }, (_unused, at) => `/${String(at)}${'x'.repeat(250)}`)
    const { detail } = nativeWords([{ ...program, places }], 'linux')
    expect(detail).toContain('and 5 more before the folders')
    expect(detail.length).toBeLessThan(2000)
  })
})
