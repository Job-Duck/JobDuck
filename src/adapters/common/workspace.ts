import { homedir } from 'node:os'
import { dirname, relative, resolve, sep } from 'node:path'
import { sha256Hex } from '../../engine/common/files'
import { wasShipped } from '../../engine/common/shipped'
import { HOME_DIR } from '../../engine/common/paths'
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

/** Stands for the home label in a shipped text, so one hash covers every workspace's label. */
export const HOME_PLACEHOLDER = '{{home}}'
/** The labels a shipped text is rendered under: a workspace's own home, and any other label (absent from the text). */
const SHIPPED_HOME_LABELS = [HOME_DIR, HOME_PLACEHOLDER]

const normalizeHomeLabel = (text: string, label: string) => text.split(label).join(HOME_PLACEHOLDER)

/** The hashes of a text as rendered under each shipped label, with the label normalized back to the placeholder. */
export function shippedLabelHashes(render: (label: string) => string): string[] {
  return [...new Set(SHIPPED_HOME_LABELS.map((label) => sha256Hex(normalizeHomeLabel(render(label), label))))]
}

/**
 * Whether a text that names the home was shipped under key: as written, or with the home label normalized back to the placeholder.
 * The raw text counts because the first builds wrote `~/.jobduck` whatever the home, so a home labelled that way must not be normalized.
 */
export const wasShippedUnderLabel = (key: string, text: string, label: string) =>
  wasShipped(key, text) || wasShipped(key, normalizeHomeLabel(text, label))
