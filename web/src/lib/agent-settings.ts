import type { AgentHost, AgentStatus, RunChoice } from './agent-chat'
import { AGENT_HOST_KEY, AUGMENT_EFFORT_KEY, AUGMENT_MODEL_KEY, type Choice, type Draft, type Field, type SettingsGroup } from './forms'
import { getPath, setPath } from './paths'
import { hashFor } from './routing'

export const DEFAULT_MODEL_LABEL = 'Default Model'
export const DEFAULT_EFFORT_LABEL = 'Default Effort'
export const AGENT_SETTINGS_HREF = hashFor({ view: 'settings', section: 'general' })

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

export const effortLabel = (effort: string) => (effort === '' ? DEFAULT_EFFORT_LABEL : capitalize(effort))

/** The agent a [schedule] host value picks: that agent, or for blank the first one that can run dashboard chats. */
export function agentFor(hosts: readonly AgentHost[], hostId: unknown): AgentHost | undefined {
  return typeof hostId === 'string' && hostId !== '' ? hosts.find((host) => host.id === hostId) : hosts.find((host) => host.canChat)
}

const modelChoices = (host: AgentHost | undefined): Choice[] => (host?.models ?? []).map((model) => [model.value, model.label])
const effortChoices = (host: AgentHost | undefined): Choice[] => (host?.efforts ?? []).map((effort) => [effort, capitalize(effort)])

const offered = (choices: readonly Choice[], value: unknown) =>
  value === undefined || value === '' || choices.some(([option]) => option === value)

/** Clears a model or effort the newly picked agent does not offer, so saving the change is not refused. */
const keepOffered = (hosts: readonly AgentHost[]) => (draft: Draft, hostId: unknown): Draft => {
  const host = agentFor(hosts, hostId)
  const model = offered(modelChoices(host), getPath(draft, AUGMENT_MODEL_KEY)) ? draft : setPath(draft, AUGMENT_MODEL_KEY, '')
  return offered(effortChoices(host), getPath(model, AUGMENT_EFFORT_KEY)) ? model : setPath(model, AUGMENT_EFFORT_KEY, '')
}

/**
 * The Agent select filled from the registered agents, and the Model and Effort selects from the picked agent's own
 * choices, each hidden when that agent offers none.
 */
export function withAgentChoices(group: SettingsGroup, hosts: readonly AgentHost[], draft: Draft): SettingsGroup {
  const host = agentFor(hosts, getPath(draft, AGENT_HOST_KEY))
  const choices: Record<string, readonly Choice[]> = { [AUGMENT_MODEL_KEY]: modelChoices(host), [AUGMENT_EFFORT_KEY]: effortChoices(host) }
  const fieldFor = (field: Field): Field => {
    if (field.key === AGENT_HOST_KEY) return { ...field, options: hosts.map((agent): Choice => [agent.id, agent.label]), after: keepOffered(hosts) }
    const own = choices[field.key]
    if (!own) return field
    const blank: Choice = ['', field.key === AUGMENT_MODEL_KEY ? DEFAULT_MODEL_LABEL : DEFAULT_EFFORT_LABEL]
    return { ...field, options: [blank, ...own], when: () => own.length > 0 }
  }
  return { ...group, fields: group.fields.map(fieldFor) }
}

/** "Fable · High": the model and effort a run uses, named as the agent's adapter names them. */
export function runChoiceText(status: Pick<AgentStatus, 'models'>, choice: RunChoice): string {
  const model = choice.model === '' ? DEFAULT_MODEL_LABEL : status.models?.find((option) => option.value === choice.model)?.label ?? choice.model
  return `${model} · ${effortLabel(choice.effort)}`
}
