// Arguments as one Windows command line, the way the C runtime splits it again, for the installer to pass on. Pure.

function quote (argument: string): string {
  if (argument !== '' && !/[\s"]/.test(argument)) return argument
  // Backslashes are literal except before a quote, where each is written twice; the closing quote counts.
  return `"${argument.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`
}

export const windowsCommandLine = (args: readonly string[]): string => args.map(quote).join(' ')
