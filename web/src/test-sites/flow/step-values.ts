import type { StepBody } from '../api'
import type { FieldSpec, FieldValue, FlowSpec, StepSpec } from '../types'

export type StepValues = Record<string, FieldValue>
export type StepFiles = Record<string, File>

const CHECKED = 'true'
const UNCHECKED = 'false'

const emptyValue = (field: FieldSpec): FieldValue => (field.kind === 'checkbox' ? false : '')

export function initialValues(step: StepSpec, saved: StepValues): StepValues {
  return Object.fromEntries((step.fields ?? []).map((field) => [field.id, saved[field.id] ?? emptyValue(field)]))
}

function multipartBody(fields: FieldSpec[], values: StepValues, files: StepFiles): FormData {
  const form = new FormData()
  for (const field of fields) {
    const file = files[field.id]
    const value = values[field.id] ?? emptyValue(field)
    if (file) form.append(field.id, file)
    else if (typeof value === 'boolean') form.append(field.id, value ? CHECKED : UNCHECKED)
    else form.append(field.id, value)
  }
  return form
}

export function formStepBody(step: StepSpec, values: StepValues, files: StepFiles): StepBody {
  const fields = step.fields ?? []
  if (fields.some((field) => field.kind === 'file')) return multipartBody(fields, values, files)
  return { values: Object.fromEntries(fields.map((field) => [field.id, values[field.id] ?? emptyValue(field)])) }
}

export const flowFields = (flow: FlowSpec): FieldSpec[] =>
  flow.steps.filter((step) => step.kind === 'form').flatMap((step) => step.fields ?? [])

export function displayValue(value: FieldValue | undefined): string {
  if (value === true) return 'Yes'
  if (value === false) return 'No'
  return value === undefined || value === '' ? 'Not Provided' : value
}
