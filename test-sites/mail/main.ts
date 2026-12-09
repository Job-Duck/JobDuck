import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { MAIL_URL_ENV, createMailServer } from './server'

if (import.meta.main) {
  try {
    await createMailServer({ baseUrl: process.env[MAIL_URL_ENV] ?? '' }).connect(new StdioServerTransport())
  } catch (error) {
    process.stderr.write(`[mail] ${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}
