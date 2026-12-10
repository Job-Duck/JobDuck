const POSIX_PLAIN = /^[A-Za-z0-9_@%+=:,./-]+$/
const CMD_PLAIN = /^[A-Za-z0-9_@+=:,./\\-]+$/

/** One word for sh, bash or zsh: bare when safe, else single-quoted with each ' closed, escaped and reopened. */
export const posixWord = (value: string) => (POSIX_PLAIN.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`)

/** One word for cmd.exe: bare when safe, else double-quoted (a Windows path cannot hold a double quote). */
export const cmdWord = (value: string) => (CMD_PLAIN.test(value) ? value : `"${value}"`)

/** One line that changes to the folder, then runs argv: `cd <dir> && …` for POSIX shells, `cd /d <dir> && …` for cmd.exe. */
export function inFolderCommand(folder: string, argv: readonly string[], platform: NodeJS.Platform): string {
  if (platform === 'win32') return `cd /d ${cmdWord(folder)} && ${argv.map(cmdWord).join(' ')}`
  return `cd ${posixWord(folder)} && ${argv.map(posixWord).join(' ')}`
}
