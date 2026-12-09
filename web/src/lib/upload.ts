import { postJSON } from '@/lib/api'
import { base64Of } from '@/lib/base64'
import { type ManualApplicationDraft, manualApplicationBody } from '@/lib/manual-application'
import type { InboxUpload } from '@/lib/types'

export async function uploadToInbox(file: File): Promise<InboxUpload> {
  return postJSON<InboxUpload>('/api/inbox', { name: file.name, data: await base64Of(file) })
}

export async function addApplication(draft: ManualApplicationDraft, pdf: File | null): Promise<{ id: number }> {
  const payload = draft.source === 'pdf' && pdf ? { name: pdf.name, base64: await base64Of(pdf) } : null
  return postJSON<{ id: number }>('/api/applications', manualApplicationBody(draft, payload))
}
