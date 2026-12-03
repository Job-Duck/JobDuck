import { WORK_AUTHORIZATION_OPTIONS } from '../data/applicant'
import type { FieldSpec, GateKind, StepSpec } from '../engine/types'

export const YES_NO = ['Yes', 'No']
const RESUME_EXTENSIONS = ['.pdf', '.docx']
const DECLINE = 'Decline To Self-Identify'

export const FIELDS = {
  firstName: { id: 'firstName', label: 'First Name', kind: 'text', required: true, prefill: 'firstName' },
  lastName: { id: 'lastName', label: 'Last Name', kind: 'text', required: true, prefill: 'lastName' },
  email: { id: 'email', label: 'Email Address', kind: 'email', required: true, prefill: 'email' },
  phone: { id: 'phone', label: 'Phone Number', kind: 'tel', required: true, prefill: 'phone' },
  city: { id: 'city', label: 'City', kind: 'text', prefill: 'city' },
  country: { id: 'country', label: 'Country', kind: 'text', prefill: 'country' },
  headline: { id: 'headline', label: 'Professional Headline', kind: 'text', prefill: 'headline' },
  portfolio: { id: 'portfolioUrl', label: 'Portfolio Website', kind: 'url', prefill: 'portfolioUrl' },
  profileLink: { id: 'profileLink', label: 'Professional Profile Link', kind: 'url' },
  yearsExperience: {
    id: 'yearsExperience', label: 'Years Of Experience', kind: 'text', required: true, prefill: 'yearsExperience',
  },
  skills: { id: 'skills', label: 'Skills', kind: 'textarea', prefill: 'skills' },
  resume: { id: 'resume', label: 'Resume', kind: 'file', required: true, accept: RESUME_EXTENSIONS },
  resumeOnFile: {
    id: 'resume', label: 'Resume On File', kind: 'file', required: true, accept: RESUME_EXTENSIONS, prefill: 'resumeFileName',
  },
  coverLetter: { id: 'coverLetter', label: 'Cover Letter', kind: 'file', accept: RESUME_EXTENSIONS },
  workAuthorization: {
    id: 'workAuthorization', label: 'Work Authorization', kind: 'select', required: true,
    options: WORK_AUTHORIZATION_OPTIONS, prefill: 'workAuthorization',
  },
  sponsorship: {
    id: 'sponsorship', label: 'Will You Now Or In The Future Require Visa Sponsorship?', kind: 'radio', required: true,
    options: YES_NO,
  },
  startDate: { id: 'startDate', label: 'Earliest Start Date', kind: 'date' },
  salaryExpectation: { id: 'salaryExpectation', label: 'Salary Expectation', kind: 'text' },
  relocate: { id: 'relocate', label: 'Are You Willing To Relocate?', kind: 'radio', options: YES_NO },
  gender: { id: 'gender', label: 'Gender', kind: 'select', options: ['Woman', 'Man', 'Non-Binary', DECLINE] },
  ethnicity: {
    id: 'ethnicity', label: 'Race Or Ethnicity', kind: 'select',
    options: ['Asian', 'Black Or African American', 'Hispanic Or Latino', 'White', 'Two Or More Races', DECLINE],
  },
  veteran: {
    id: 'veteran', label: 'Veteran Status', kind: 'select',
    options: ['I Am A Protected Veteran', 'I Am Not A Protected Veteran', DECLINE],
  },
  disability: {
    id: 'disability', label: 'Disability Status', kind: 'select',
    options: ['Yes, I Have A Disability', 'No, I Do Not Have A Disability', DECLINE],
  },
  certify: {
    id: 'certify', label: 'I Certify That My Answers Are True And Complete', kind: 'checkbox', required: true,
  },
} satisfies Record<string, FieldSpec>

export const CONTACT_FIELDS: FieldSpec[] = [FIELDS.firstName, FIELDS.lastName, FIELDS.email, FIELDS.phone]

export const EEO_FIELDS: FieldSpec[] = [FIELDS.gender, FIELDS.ethnicity, FIELDS.veteran, FIELDS.disability]

export const gateStep = (gate: GateKind, title: string): StepSpec => ({ id: gate, title, kind: 'gate', gate })

export const reviewStep = (confirm: string): StepSpec => ({
  id: 'review', title: 'Review Your Application', kind: 'review', confirm,
})
