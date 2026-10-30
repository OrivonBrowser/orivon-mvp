// An extension's id: Chromium derives it from the extension's key as 32 letters a to p. One definition for the principal that
// names an extension (`./principal.ts`) and the frame check that builds one (`./origin.ts`).

const EXTENSION_ID = /^[a-p]{32}$/

export function isExtensionId (text: unknown): text is string {
  return typeof text === 'string' && EXTENSION_ID.test(text)
}
