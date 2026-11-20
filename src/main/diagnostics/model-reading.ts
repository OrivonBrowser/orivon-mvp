// How a report states each model connection: kinds, counts and fixed words, never a name, an address, a key or what was asked. Plain types and the
// functions that restate a reading field by field, so a reader that knows more cannot put it in a report.
/** One model connection, as a report states it: kinds, counts and fixed words, never a name, an address, a key or what was asked. */
export interface ModelReading {
  /** The kind of service it speaks to, such as `openai-compatible`. */
  readonly kind: string
  /** How the person pays for its answers: `subscription`, `per-request` or `none`. */
  readonly billing: string
  /** Whether it is a server of this computer or a home network. */
  readonly local: boolean
  /** How many models the service listed for it. */
  readonly models: number
  /** `connected`, `needs-sign-in`, `usage-limit` or `failing`. */
  readonly state: string
  /** The kind of failure behind a state that is not `connected` (a fixed word), or an empty string. */
  readonly reason: string
  /** Calls kept in the call record, by how each ended (a fixed word), and the tokens they used; `siteCalls` counts only the calls sites made, never which site or what was asked. */
  readonly calls: number
  readonly outcomes: Readonly<Record<string, number>>
  readonly siteCalls?: Readonly<Record<string, number>>
  readonly inputTokens: number
  readonly outputTokens: number
  /** What the person chose for the connection, in fixed words: whether a model is chosen and still on its list (never which), and the effort chosen. */
  readonly choice: ChoiceReading
  /** For a connection spoken through the Messages route, where an effort may be chosen: calls by the effort they were asked with (a level, or `none`), and those whose chosen effort was left out because the model that ran does not take it. */
  readonly efforts?: Readonly<Record<string, number>>
  readonly effortsDropped?: number
  /** For a connection that signs in: `signed-in`, `signed-out` or `unknown` (not read yet). Absent for one that holds a key. */
  readonly signIn?: string
  /** Its place among every row that answers `LLM_0_1`, from 1 (a call asks the first that is on): why another connection answers instead. */
  readonly position?: number
  /** Whether its row among the integrations is on: a row that is off is never asked. */
  readonly on?: boolean
  /** For a connection that holds a key or a sign-in: `kept` when it outlives this run, `this-run` when no system keyring keeps it, so it is asked for again after a restart. */
  readonly keys?: string
  /** What a connection to a program on this computer adds: where the program was found (a kind of place, never a path), its version, how its login read, and the sessions it holds. */
  readonly program?: ProgramReading
  /** For a connection whose models are given their own signed thinking back: how many calls carried it and what is kept. Absent for any other. */
  readonly thinking?: ThinkingReading
}

/** What the person chose for a connection: never the id of a model, which a caller or a service may have chosen the words of. */
export interface ChoiceReading {
  /** `none` when no model is chosen, `listed` when the one chosen is still on the connection's list, `not-listed` when it is not. */
  readonly model: string
  /** The effort chosen: a level, or `default` when none is. */
  readonly effort: string
}

/** What a connection gives back of the thinking its models signed, in counts: never a word of it, a signature, a hash or the key of a conversation. */
export interface ThinkingReading {
  /** For each way a call ended (the keys of `outcomes`): the calls that gave thinking back and the turns they gave in all, zero for both where none did. */
  readonly given: Readonly<Record<string, { readonly calls: number, readonly turns: number }>>
  /** The conversations, turns and bytes kept for the connection now. */
  readonly held: { readonly conversations: number, readonly turns: number, readonly bytes: number }
}

/** A reading of the thinking given back, restated field by field so a reader that knows more cannot put it in a report. */
function thinkingStated ({ given, held }: ThinkingReading): ThinkingReading {
  return {
    given: Object.fromEntries(Object.entries(given).map(([outcome, { calls, turns }]) => [outcome, { calls, turns }])),
    held: { conversations: held.conversations, turns: held.turns, bytes: held.bytes }
  }
}

/** The state of the program behind a connection that runs one, in fixed words and counts. */
export interface ProgramReading {
  readonly pathKind: string
  readonly version: string
  readonly login: string
  readonly plan: string
  readonly sessions: number
  /** Requests the program's own tool bridge turned away, by the reason (a fixed word). */
  readonly bridgeRefused: Readonly<Record<string, number>>
  /** Sessions that were not started or were ended at their first event, by the reason (a fixed word): a program that is not the person's, one that lists commands, a login that changed. */
  readonly sessionsRefused: Readonly<Record<string, number>>
  /** Where the program's models come from: `detected` (it listed them), `fallback` (it did not) or `not-asked`. */
  readonly modelsFrom: string
  /** For a fallback, why, as a fixed word; empty otherwise. */
  readonly modelsFallback: string
  /** The id a call that names no model and has none chosen runs with when the program listed its models; the word `fallback` or `not-asked` otherwise. */
  readonly defaultModel: string
  /** Calls that reached the program, by the effort they were started with: a level, or `none`. */
  readonly efforts: Readonly<Record<string, number>>
  /** Calls whose chosen effort was left out because their model does not list it. */
  readonly effortsDropped: number
  /** Answers kept going by usage items sent while the program worked and nothing else came. */
  readonly answersKeptAlive: number
  /** Retries of a request the program reported making by itself, and the same by the word it gave for why (a fixed list). */
  readonly apiRetries: number
  readonly apiRetriesBy: Readonly<Record<string, number>>
}

/** A reading of the program, restated field by field so a reader that knows more cannot put it in a report. */
function programStated (program: ProgramReading): ProgramReading {
  return {
    pathKind: program.pathKind,
    version: program.version,
    login: program.login,
    plan: program.plan,
    sessions: program.sessions,
    bridgeRefused: { ...program.bridgeRefused },
    sessionsRefused: { ...program.sessionsRefused },
    modelsFrom: program.modelsFrom,
    modelsFallback: program.modelsFallback,
    defaultModel: program.defaultModel,
    efforts: { ...program.efforts },
    effortsDropped: program.effortsDropped,
    answersKeptAlive: program.answersKeptAlive,
    apiRetries: program.apiRetries,
    apiRetriesBy: { ...program.apiRetriesBy }
  }
}

/** One reading as the report states it: every field copied by name, so nothing a reader added beyond the type is carried. */
export function modelReadingStated ({ kind, billing, local, models, state, reason, calls, outcomes, siteCalls, inputTokens, outputTokens, choice, efforts, effortsDropped, signIn, position, on, keys, program, thinking }: ModelReading): ModelReading {
  return { kind, billing, local, models, state, reason, calls, outcomes: { ...outcomes }, ...(siteCalls === undefined ? {} : { siteCalls: { ...siteCalls } }), inputTokens, outputTokens, choice: { model: choice.model, effort: choice.effort }, ...(efforts === undefined ? {} : { efforts: { ...efforts } }), ...(effortsDropped === undefined ? {} : { effortsDropped }), ...(thinking === undefined ? {} : { thinking: thinkingStated(thinking) }), ...(signIn === undefined ? {} : { signIn }), ...(position === undefined ? {} : { position }), ...(on === undefined ? {} : { on }), ...(keys === undefined ? {} : { keys }), ...(program === undefined ? {} : { program: programStated(program) }) }
}
