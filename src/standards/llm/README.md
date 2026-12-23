# `src/standards/llm/`: what every provider of `LLM_0_1` shares

The shapes of the code as a provider reads and writes them (`model-types.ts`), the rules a request and an item hold beyond their declared shape (`request-rules.ts`), the
kinds of failure and the person's words for them (`failure-words.ts`, `errors.ts`), the usage item said while a model is quiet (`keep-alive.ts`), the key a service is
given for a conversation (`conversation-key.ts`) and the byte work all of these need in a page (`bytes.ts`).

Pure and page-safe: Web Crypto and `Uint8Array`, no `node:*`, no I/O, and no vendor's name. It depends on [`src/contracts/`](../../contracts/) and
[`../official/`](../official/) (a test holds a figure to the module's meter), and on nothing else.
