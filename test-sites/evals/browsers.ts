import { DEFAULT_BROWSER_ID } from './settings'

export interface BrowserAdapter {
  id: string
  hostArgs: string[]
  allowedTools: string[]
  systemNote: string
}

const CHROME_TOOL_PREFIX = 'mcp__claude-in-chrome__'
const CHROME_TOOLS = [
  'tabs_context_mcp', 'tabs_create_mcp', 'navigate', 'get_page_text', 'read_page', 'find', 'form_input', 'computer',
  'file_upload', 'tabs_close_mcp',
]

const chrome: BrowserAdapter = {
  id: 'chrome',
  hostArgs: ['--chrome'],
  allowedTools: ['ToolSearch', ...CHROME_TOOLS.map((tool) => `${CHROME_TOOL_PREFIX}${tool}`)],
  systemNote: [
    "The browser is the user's own Chrome, which they keep using for other things.",
    'Work only in tabs you create with tabs_create_mcp in this session; never read, switch to, navigate or close any other tab.',
    'Never sign out of, sign in to, or change any account the user is signed in to.',
    'Close every tab you created with tabs_close_mcp before you give your final answer.',
  ].join(' '),
}

export const BROWSER_ADAPTERS: readonly BrowserAdapter[] = [chrome]

export function browserById(id: string = DEFAULT_BROWSER_ID, adapters: readonly BrowserAdapter[] = BROWSER_ADAPTERS): BrowserAdapter {
  const adapter = adapters.find((candidate) => candidate.id === id)
  if (!adapter) throw new Error(`unknown browser "${id}" (expected one of ${adapters.map((entry) => entry.id).join(', ')})`)
  return adapter
}
