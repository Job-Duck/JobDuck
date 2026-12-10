export const PLACEHOLDER_PDF = Buffer.from('%PDF-1.4\n% placeholder job description\n')

export const pdfUpload = (bytes: Buffer = PLACEHOLDER_PDF, name = 'Acme role.pdf') => ({ name, base64: bytes.toString('base64') })
