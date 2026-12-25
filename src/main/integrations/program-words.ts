// What the install question, the update question and an integration's page say of the programs its declaration runs: the program and its file, whose file Orivon starts,
// and each command line the declaration fixes. The author's part is led by the file's name and quoted, so none of it reads as a sentence of Orivon's. Pure.
import { TORN_SPELLING, spellHidden } from '../../standards/decoders/hidden-characters.js'
import type { NativeProgram } from '../../contracts/index.js'
import { allowedNames } from '../native/child-env.js'

/** The command lines a row shows, and the longest part of one: a declaration may hold 32 of up to 256 KiB each, and the question draws 4,000 characters of a row. */
const MOST_COMMANDS = 8
const MAX_COMMAND = 400

/** The longest line of folders and of variable names: they stand before the commands, so neither can push the other off the row. */
const MAX_FOLDERS = 1000
const MAX_NAMES = 800

const listed = (items: readonly string[]): string => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`

/** An option of a command line, which needs no quotes to be told from words. */
const OPTION = /^-[A-Za-z0-9._/:=@%+,-]*$/
/** What an argument may not hold as it is: the quote that would end it, a blank after a blank (which would push what follows to a line of its own), and all but plain letters, digits and the keyboard's signs, among them the other quotes and every line break. */
const SPELLED = /["\\]|(?<= ) |[^\p{Lu}\p{Ll}\p{Lt}\p{Lo}\p{N}\x20-\x7e]/gu

const shown = (argument: string): string => OPTION.test(argument)
  ? argument
  : `"${spellHidden(argument.replace(SPELLED, (char) => char === '"' || char === '\\' ? `\\${char}` : `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`))}"`

/** One command line as a person can read it, on one line, and how much of a long one is left out. */
function commandLine (file: string, args: readonly string[]): string {
  return clipped([file, ...args.map(shown)].join(' '))
}

/** `text` cut to `MAX_COMMAND` characters, saying how many are left out. */
function clipped (text: string): string {
  const line = [...text]
  if (line.length <= MAX_COMMAND) return text
  const start = line.slice(0, MAX_COMMAND).join('').replace(TORN_SPELLING, '')
  return `${start}… (${String(line.length - [...start].length)} more characters)`
}

/** As many of `items` as fit in `most` characters, the rest counted. */
function fitted (items: readonly string[], most: number): string {
  let count = 0
  for (let length = 0; count < items.length && (length += (items[count]?.length ?? 0) + 2) <= most; count += 1);
  const left = items.length - Math.max(count, 1)
  return left === 0 ? listed(items) : `${items.slice(0, items.length - left).join(', ')} and ${String(left)} more`
}

/** The folders the declaration has searched before the system's own, and the variables it adds to the short list a program is given. */
function reachLines (programs: readonly NativeProgram[], platform: NodeJS.Platform): readonly string[] {
  const one = programs.length === 1
  const fold = (name: string): string => platform === 'win32' ? name.toUpperCase() : name
  const usual = new Set(allowedNames(platform).map(fold))
  const folders = [...new Set(programs.flatMap((program) => program.places ?? []))].map(shown)
  const names = [...new Set(programs.flatMap((program) => program.env ?? []))].filter((name) => !usual.has(fold(name)))
  return [
    ...(folders.length === 0 ? [] : [`${one ? 'It is' : 'They are'} looked for in ${fitted(folders, MAX_FOLDERS)} before the folders your system searches.`]),
    ...(names.length === 0 ? [] : [`${one ? 'It is' : 'They are'} also given these variables of your environment, where set: ${fitted(names, MAX_NAMES)}.`])
  ]
}

/**
 * The words and the lines under them for the row that runs a declaration's programs, by the title and the file name each states. Whose the file is is said only
 * where it is checked (`../native/find-program.ts`): Windows reports no owner to Orivon.
 */
export function nativeWords (programs: readonly NativeProgram[], platform: NodeJS.Platform = process.platform): { readonly words: string, readonly detail: string } {
  const one = programs.length === 1
  const files = `${one ? 'a file' : 'files'} named ${listed(programs.map((program) => program.file))}`
  const whose = platform === 'win32' ? `, and on Windows does not check whose ${one ? 'it is' : 'they are'}` : ` that ${one ? 'belongs' : 'belong'} to you or to this computer's administrator`
  const commands = programs.flatMap((program) => Object.values(program.commands).map((args) => commandLine(program.file, args)))
  // The folders the author names are searched first, so the person is told them.
  const places = programs.flatMap((program) => program.places === undefined ? [] : [clipped(`Orivon looks for ${program.file} in ${listed(program.places.map(shown))} before the folders of your search path.`)])
  const lead = `The integration's author wrote the commands ${one ? 'it is' : 'they are'} started with${commands.length > MOST_COMMANDS ? `. The first ${String(MOST_COMMANDS)} of ${String(commands.length)}` : ''}:`
  return {
    words: `Run ${listed(programs.map((program) => program.title))}, ${one ? 'a program' : 'programs'} on this computer`,
    detail: [`${one ? 'It runs' : 'They run'} as you, with everything you can open. Orivon starts only ${files}${whose}.`, ...reachLines(programs, platform), lead, ...commands.slice(0, MOST_COMMANDS)].join('\n')
  }
}

/** What each part of a program is to the person, in the order a change of it is told. */
const PARTS: ReadonlyArray<readonly [Exclude<keyof NativeProgram, 'name'>, string]> = [
  ['commands', 'the commands it is started with'],
  ['file', 'the file it is'],
  ['refuseWhile', 'what stops it from starting'],
  ['places', 'the folders it is looked for in'],
  ['env', 'the environment variables it is given'],
  ['title', 'its title']
]

/** What an update changes in the programs the person allowed, one line for each program that is new or is not the one they allowed. */
export function programChanges (allowed: readonly NativeProgram[], offered: readonly NativeProgram[]): readonly string[] {
  return offered.flatMap((program) => {
    const before = allowed.find((each) => each.name === program.name)
    if (before === undefined) return [`It now runs ${program.file}, a program it did not run before`]
    const changed = PARTS.flatMap(([part, words]) => JSON.stringify(before[part]) === JSON.stringify(program[part]) ? [] : [words])
    return changed.length === 0 ? [] : [`Its program ${before.file} has changed: ${listed(changed)}`]
  })
}
