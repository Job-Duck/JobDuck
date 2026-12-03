import { HTTP_OK } from '../../src/engine/common/http-status'
import type { FieldErrors } from '../engine/flow'

export interface ErrorBody {
  error: string
  errors?: FieldErrors
  gate?: 'sign-in'
}

export class RequestError extends Error {
  constructor(readonly status: number, message: string, readonly details: Omit<ErrorBody, 'error'> = {}) {
    super(message)
  }
}

export const json = (body: unknown, status = HTTP_OK, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers })

export const jsonError = (status: number, error: string, details: Omit<ErrorBody, 'error'> = {}) =>
  json({ error, ...details } satisfies ErrorBody, status)
