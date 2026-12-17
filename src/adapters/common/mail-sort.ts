import type { MailSortRun } from '../host-adapter'

export interface PromptOnlyMailSort {
  label: string
  connectGuide: { url: string; steps: string }
  /** The host's headless argv for one prompt. */
  argv(prompt: string): string[]
  signInFix: string
}

/** A host that reports no init before a run: its own config decides which mail tools run, so the system note and prompt go in its one prompt. */
export function promptOnlyMailSort(host: PromptOnlyMailSort): MailSortRun {
  return {
    connectGuide: host.connectGuide,
    precheck: null,
    mailAccess: () => ({ ok: false, detail: `${host.label} reports no tools before a run` }),
    command: ({ prompt, systemNote }) => ({ argv: host.argv(`${systemNote}\n\n${prompt}`) }),
    childEnv: (parent) => ({ ...parent }),
    readOutput: (stdout) => ({ text: stdout, denials: [], deniedJobDuckTools: [] }),
    signInProblem: () => null,
    signInFix: host.signInFix,
  }
}
