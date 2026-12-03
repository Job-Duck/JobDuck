import { homedir } from 'node:os'
import { dirname, relative, resolve, sep } from 'node:path'
import type { HostContext } from '../host-adapter'

export const userHomeOf = (ctx: Pick<HostContext, 'userHome'>) => ctx.userHome ?? homedir()

export const isWorkspaceLocal = (ctx: HostContext) => dirname(resolve(ctx.home)) === resolve(ctx.workspace)

const slashes = (path: string) => path.split(sep).join('/')

export function homeLabel(ctx: HostContext): string {
  const home = resolve(ctx.home)
  if (isWorkspaceLocal(ctx)) return slashes(relative(resolve(ctx.workspace), home))
  const user = resolve(userHomeOf(ctx))
  const prefix = user.endsWith(sep) ? user : `${user}${sep}`
  return home.startsWith(prefix) ? `~/${slashes(home.slice(prefix.length))}` : home
}
