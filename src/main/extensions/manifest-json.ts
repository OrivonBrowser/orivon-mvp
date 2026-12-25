// manifest.json and messages.json as Chrome reads them: a byte-order mark and `//` or `/* */` comments are allowed. Pure.

/** A string is matched first, so what looks like a comment inside one stays. */
const STRING_OR_COMMENT = /("(?:[^"\\\n]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g

export function parseManifestJson (text: string, what: string): unknown {
  const stripped = text.replace(/^\uFEFF/, '').replace(STRING_OR_COMMENT, (_match, string: string | undefined) => string ?? ' ')
  try {
    return JSON.parse(stripped)
  } catch (error) {
    throw new Error(`${what} is not valid JSON: ${(error as Error).message}`)
  }
}
