import type {
  BankRecurringItem, BankRecurringQuestion, RecurringCadence, RecurringDirection, RecurringNature, RecurringRole,
} from '@/types'

/** As an adjective: « Paiement mensuel », « Revenu mensuel ». */
export const CADENCE_LABELS: Record<RecurringCadence, string> = {
  weekly: 'hebdomadaire',
  biweekly: 'toutes les 2 semaines',
  fourweekly: 'toutes les 4 semaines',
  monthly: 'mensuel',
  bimonthly: 'bimestriel',
  quarterly: 'trimestriel',
  semiannual: 'semestriel',
  annual: 'annuel',
}

/** After an amount: « 21,60 € / mois ». */
export const CADENCE_PER: Record<RecurringCadence, string> = {
  weekly: '/ semaine',
  biweekly: '/ 2 semaines',
  fourweekly: '/ 4 semaines',
  monthly: '/ mois',
  bimonthly: '/ 2 mois',
  quarterly: '/ trimestre',
  semiannual: '/ semestre',
  annual: '/ an',
}

/**
 * The natures the picker offers for each direction, roof first, salary first:
 * the API refuses a salary on a payment and a phone plan on an income.
 */
export const NATURES: Record<RecurringDirection, readonly RecurringNature[]> = {
  expense: ['housing', 'energy', 'insurance', 'credit', 'telecom', 'transport', 'sport', 'leisure', 'software', 'other'],
  income: ['salary', 'allowance', 'pension', 'rental', 'support', 'interest', 'other'],
}

export const NATURE_LABELS: Record<RecurringNature, string> = {
  housing: 'Logement',
  energy: 'Énergie',
  insurance: 'Assurance',
  credit: 'Crédit',
  telecom: 'Télécom',
  transport: 'Transport',
  sport: 'Sport',
  leisure: 'Loisirs',
  software: 'Logiciels',
  salary: 'Salaire',
  allowance: 'Aides et allocations',
  pension: 'Pension, retraite',
  rental: 'Loyers perçus',
  support: "Aide d'un proche",
  interest: 'Intérêts',
  other: 'Autre',
}

/**
 * What an operation's badge adds when it is not a plain due date. A refund on
 * an income is a debit taking part of it back, not money coming in.
 */
export function roleNote(role: RecurringRole, direction: RecurringDirection): string | null {
  const notes: Record<RecurringRole, string | null> = {
    regular: null,
    extra: 'hors échéance',
    cancelled: 'annulée',
    refund: direction === 'income' ? 'reprise' : 'remboursement',
    manual: null,
  }
  return notes[role]
}

/** « Paiement mensuel · 21,60 € depuis juillet 2025 ? » — `amount` comes formatted. */
export function questionText(question: BankRecurringQuestion, amount: string): string {
  const [year, month] = question.since.split('-').map(Number)
  const since = new Date(year!, month! - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })
  const approx = question.variable ? '≈ ' : ''
  const kind = question.direction === 'income' ? 'Revenu' : 'Paiement'
  return `${kind} ${CADENCE_LABELS[question.cadence]} · ${approx}${amount} depuis ${since} ?`
}

const MONTH_YEAR = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: 'numeric' })

/** « depuis mai 2026 » while it runs, else « nov. 2022 – mars 2023 », or one month alone. */
export function periodText(firstDate: string, lastDate: string, running: boolean): string {
  const month = (day: string) => MONTH_YEAR.format(new Date(`${day.slice(0, 7)}-01T00:00:00`))
  if (running) return `depuis ${month(firstDate)}`
  const first = month(firstDate)
  const last = month(lastDate)
  return first === last ? first : `${first} – ${last}`
}

/** Counted in the expenses, or the income: once the user said yes to it. */
export function isCounted(item: BankRecurringItem): boolean {
  return item.state === 'confirmed'
}

/** Counted and not over: what the list shows first, late ones included. */
export function isCurrent(item: BankRecurringItem): boolean {
  return isCounted(item) && item.status !== 'ended'
}

/**
 * What the monthly and yearly totals add up — a late one may be over already,
 * and one a rule types otherwise no longer counts as a payment or an income.
 */
export function isInTotal(item: BankRecurringItem): boolean {
  return isCounted(item) && !item.retyped && (item.status === 'active' || item.status === 'stale')
}
