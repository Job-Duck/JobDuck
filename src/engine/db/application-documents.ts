import { type Db, nowIso, one } from './client'

export const DOCUMENT_KINDS = ['job_description'] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]

export interface ApplicationDocument {
  id: number
  application_id: number
  kind: DocumentKind
  path: string
  sha256: string
  original_name: string | null
  added_at: string
}

export function listApplicationDocuments(db: Db, applicationId: number): ApplicationDocument[] {
  return db.prepare('SELECT * FROM application_documents WHERE application_id = ? ORDER BY kind')
    .all(applicationId) as ApplicationDocument[]
}

export interface SaveDocumentInput {
  applicationId: number
  kind: DocumentKind
  path: string
  sha256: string
  originalName?: string
}

export function saveApplicationDocument(db: Db, input: SaveDocumentInput): ApplicationDocument {
  const row = one<ApplicationDocument>(db.prepare(`INSERT INTO application_documents
      (application_id, kind, path, sha256, original_name, added_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (application_id, kind) DO UPDATE SET path = excluded.path, sha256 = excluded.sha256,
        original_name = excluded.original_name, added_at = excluded.added_at
      RETURNING *`), input.applicationId, input.kind, input.path, input.sha256, input.originalName ?? null, nowIso())
  if (!row) throw new Error(`saving the ${input.kind} of application ${input.applicationId} returned no row`)
  return row
}
