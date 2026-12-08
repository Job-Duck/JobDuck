import { spawn } from 'node:child_process'
import { dirname } from 'node:path'

/** Starts a program from an argument array and returns at once; it never waits for the program or reports its result. */
export type LaunchExec = (argv: string[]) => void

/** The command that opens the system's file manager at a file, selecting it where the platform can. */
export function revealCommand(path: string, platform: NodeJS.Platform): string[] {
  if (platform === 'darwin') return ['open', '-R', path]
  if (platform === 'win32') return ['explorer', `/select,${path}`]
  return ['xdg-open', dirname(path)]
}

export const launchDetached: LaunchExec = ([command, ...args]) => {
  if (command === undefined) return
  const child = spawn(command, args, { detached: true, stdio: 'ignore', shell: false })
  child.on('error', (error) => process.stderr.write(`jobduck dashboard: could not run ${command}: ${error.message}\n`))
  child.unref()
}
