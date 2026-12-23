// What the connections need of the ChatGPT plan's sign-in: signing in, a current access token, and the output limit the plan's route does not keep. A failure thrown by `accessFor` or `renewing`
// carries the engine's failure kind as `kind` or `platformCode`.
import type { EngineCall, EngineFinal, EngineItem, EngineModel, EngineRequest } from '../engine-port.js'

export interface PlanTokens {
  readonly clientId: string
  /** The account signed in to: one account is one connection. */
  readonly subject: string
  readonly refresh: string
}

export type SignedIn<Tokens extends PlanTokens> = { readonly ok: true, readonly tokens: Tokens } | { readonly ok: false, readonly words: string }

export interface PlanPort<Tokens extends PlanTokens = PlanTokens> {
  readonly name: string
  /** The one address the plan's route is reached at. */
  readonly address: string
  readonly models: readonly EngineModel[]
  /** The button and the sentences of the sign-in. */
  readonly words: Readonly<Record<string, string>>
  /** Signs in: `show` is told the address the person opens. `clientId` signs in as the client the service issued before. */
  signIn: (clientId: string | undefined, show: (url: string) => void, signal: AbortSignal) => Promise<SignedIn<Tokens>>
  keep (connectionId: string, tokens: Tokens): Promise<boolean>
  accessFor: (connectionId: string) => Promise<string>
  /** `fetch` for the connection, which sends a request the service refused for its token once more with a renewed one. */
  renewing: (connectionId: string, fetch: EngineCall['fetch']) => EngineCall['fetch']
  /** Ends the answer at the request's own output limit, as `length`. */
  limited: (answer: AsyncGenerator<EngineItem, EngineFinal>, request: EngineRequest, stop: () => void) => AsyncGenerator<EngineItem, EngineFinal>
  clientIdOf: (connectionId: string) => Promise<string | undefined>
  subjectOf: (connectionId: string) => Promise<string | undefined>
  signInState: (connectionId: string) => 'signed-in' | 'signed-out' | 'unknown'
  /** Reads what is kept of these connections, so `signInState` knows each. */
  warm: (connectionIds: readonly string[]) => Promise<void>
  /** Revokes the sign-in at the service. False when the service did not accept it. */
  revoke: (connectionId: string) => Promise<boolean>
  revokeTokens (tokens: Tokens): Promise<boolean>
  forget: (connectionId: string) => Promise<void>
}
