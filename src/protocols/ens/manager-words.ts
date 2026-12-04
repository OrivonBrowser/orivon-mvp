// What the person is told when a name cannot be judged, in the sentences the ENS provider of this browser says under `unavailable` (`src/main/standards/failure-words.ts`).

export const CANNOT_JUDGE_RESOLVER = "this name's resolver did not accept the change when it was tried, so nothing was sent"
export const CANNOT_READ_RESOLVER = "this name's resolver did not give the contenthash it holds now, so nothing was sent"
export const CANNOT_READ_OWNER = 'the owner and the resolver of this name could not be read from the registry'
export const V2_RESOLVER_REFUSES_OWNER = 'this name is on ENSv2 and its resolver does not accept a change from this account; in the ENS app set a resolver that lists this account, then publish again'
export const CANNOT_FIND_RESOLVER = 'the resolver that answers for this name could not be found, so nothing was sent'
