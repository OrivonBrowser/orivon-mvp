/**
 * The permission bits of `stats`. Windows has none and answers a folder without the search bits, a mode
 * `orivon.fs.chmod` refuses: with them, a program that copies a folder's mode can set what it read.
 */
export function modeOf (stats: { readonly mode: number, readonly isDirectory: () => boolean }, platform: NodeJS.Platform = process.platform): number {
  return (platform === 'win32' && stats.isDirectory() ? stats.mode | 0o111 : stats.mode) & 0o777
}
