import { MAX_TOTAL_USD_OPTION } from './settings'

const CENTS_PER_USD = 100

export const MISSING_TOTAL_BUDGET_MESSAGE = `No total budget: pass --${MAX_TOTAL_USD_OPTION} <n>.`

const floorToCents = (amount: number) => Math.floor(amount * CENTS_PER_USD + Number.EPSILON) / CENTS_PER_USD

export class TotalBudget {
  private spent = 0

  constructor(readonly totalUsd: number) {}

  get spentUsd(): number {
    return this.spent
  }

  get remainingUsd(): number {
    return Math.max(0, this.totalUsd - this.spent)
  }

  spend(costUsd: number): void {
    this.spent += costUsd
  }

  canStart(reserveUsd: number): boolean {
    return this.remainingUsd >= reserveUsd
  }

  callCapUsd(perCallCapUsd: number): number {
    return floorToCents(Math.min(perCallCapUsd, this.remainingUsd))
  }
}

export function caseRunsThatFit(caseRuns: number, totalUsd: number, estimatePerCaseUsd: number, reserveUsd: number): number {
  const budget = new TotalBudget(totalUsd)
  let fit = 0
  while (fit < caseRuns && budget.canStart(reserveUsd)) {
    budget.spend(estimatePerCaseUsd)
    fit++
  }
  return fit
}
