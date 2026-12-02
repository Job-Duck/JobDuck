import { BYTES_PER_MIB } from './constants'

export const INBOX_TYPES = ['.pdf', '.docx', '.doc', '.md', '.txt', '.zip', '.csv'] as const
const MAX_UPLOAD_MIB = 15
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MIB * BYTES_PER_MIB
