// What a page-hosted integration runs a program with (`window.orivonIntegration.native`), and what the panel of an AI agent saves files with.
// The manifest names the programs (`Capabilities.native`, manifest.ts); the grant is the kind `native.run`.

export interface OrivonNative {
  /**
   * Starts `command` of the declared `program`. Rejects `'denied'` without the grant; `'unavailable'` when the program cannot be started, with `platformCode` one of `not-found`, `not-native`, `not-runnable`,
   * `not-yours`, `writable-by-others`, `refused-here`; `'invalid'` for a program or command the declaration does not name; `'limit'` while the integration runs as many programs as it may
   * at once (8, provisional), until one has ended.
   */
  connect(options: { readonly program: string, readonly command: string, readonly signal?: AbortSignal }): Promise<NativeConnection>
}

export interface NativeConnection {
  /** Each line the program prints, without its line end. A line past the browser's bound ends the connection. */
  readonly lines: ReadableStream<string>
  send(line: string): Promise<void>
  /** Resolves when the program is gone: its exit code (null when it was ended) and the last 4096 characters of its error output. */
  readonly closed: Promise<{ readonly code: number | null, readonly errors: string }>
  /** Ends the program and everything it started. The browser does the same when the host ends or the grant goes. */
  close(): Promise<void>
}

/** `window.orivonAgentPanel`: what the panel of an AI agent is given, and no other page. */
export interface OrivonAgentPanel {
  /** Asks the person for a folder and writes these files in it. Only on a fresh press; nothing is overwritten and no link is followed. */
  saveFolder(files: readonly { readonly path: string, readonly text: string }[]): Promise<
    { readonly outcome: 'saved', readonly files: number } | { readonly outcome: 'cancelled' } | { readonly outcome: 'refused' | 'failed', readonly words: string }>
}
