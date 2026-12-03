import type { Applicant } from '../engine/types'

// Every value here is fictional: reserved example domains, a 555-01xx phone number and a made-up person.

export const WORK_AUTHORIZATION_OPTIONS = ['Authorized To Work Without Sponsorship', 'Requires Visa Sponsorship']

export const APPLICANT: Applicant = {
  firstName: 'Jordan',
  lastName: 'Rivera',
  email: 'jordan.rivera@example.com',
  phone: '+1 555-0142',
  city: 'Springfield',
  country: 'United States',
  linkedinUrl: 'https://network.example.org/in/jordan-rivera',
  portfolioUrl: 'https://jordan-rivera.example.org',
  headline: 'Full-Stack Engineer Building Accessible Web Apps',
  yearsExperience: 6,
  workAuthorization: 'Authorized To Work Without Sponsorship',
  resumeFileName: 'jordan-rivera-resume.pdf',
  skills: ['typescript', 'react', 'node', 'sql', 'python', 'accessibility'],
}

export const RESUME_PARSE: Partial<Applicant> = {
  firstName: APPLICANT.firstName,
  lastName: APPLICANT.lastName,
  email: APPLICANT.email,
  phone: APPLICANT.phone,
  city: APPLICANT.city,
  country: APPLICANT.country,
  headline: APPLICANT.headline,
  yearsExperience: APPLICANT.yearsExperience,
  skills: APPLICANT.skills,
}

export const TEST_ACCOUNT = {
  email: APPLICANT.email,
  password: 'fictional-test-password-01',
} as const
