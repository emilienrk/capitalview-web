import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { apiClient } from '@/api/client'
import { useBankStore } from '@/stores/bank'
import type {
  BankHistoryItem, BankLabelSeparation, BankLabelSeparationPreview, BankReviewQueue, BankTransactionItem,
  BankTransactionTypeResult, BankTypeRule, BankTypeRulePreview, BankTypeRuleWrite, CashflowType, TypeScope,
} from '@/types'
import { applyToQueue, waitingOn } from '@/utils/optimisticAnswers'

/** How operations count: the type of one of them, the rules of their labels. */
export const useCashflowTypesStore = defineStore('cashflowTypes', () => {
  const rules = ref<BankTypeRule[] | null>(null)
  /** The labels whose operations each ask alone, listed beside the rules. */
  const separations = ref<BankLabelSeparation[] | null>(null)
  const bank = useBankStore()
  /** The queue as fetched, and the revision it was asked at: the answers given since read on top. */
  const queueRead = ref<{ queue: BankReviewQueue; revision: number } | null>(null)
  const queue = computed(() =>
    queueRead.value ? applyToQueue(queueRead.value.queue, bank.answersSince(queueRead.value.revision)) : null,
  )
  /** Questions answered on part of their operations: answered again once the reload says what is left. */
  const queueWaiting = computed(() => waitingOn(queueRead.value ? bank.answersSince(queueRead.value.revision) : []))
  /** The year the queue was last asked for, null for every year. */
  const queueYear = ref<number | null>(null)

  async function setType(
    transactionId: string, type: CashflowType, scope: TypeScope, also: string[] = [],
  ): Promise<BankTransactionTypeResult> {
    const result = await apiClient.put<BankTransactionTypeResult>(
      `/banking/transactions/${encodeURIComponent(transactionId)}/type`,
      also.length ? { type, scope, also } : { type, scope },
    )
    changed()
    return result
  }

  /**
   * Answering a flow question types this operation alone, the others of its
   * label the user ticked (`also`, no rule written), or the whole label —
   * every operation of it, and those imported later.
   */
  function answerFlow(
    transactionId: string,
    type: CashflowType,
    scope: TypeScope = 'operation',
    also: string[] = [],
  ): Promise<BankTransactionTypeResult> {
    return setType(transactionId, type, scope, scope === 'operation' ? also : [])
  }

  /** Drops what the user forced on these operations, in one refresh. */
  async function clearOverride(...transactionIds: string[]): Promise<void> {
    await Promise.all(transactionIds.map((id) =>
      apiClient.delete<BankTransactionItem>(`/banking/transactions/${encodeURIComponent(id)}/type`),
    ))
    changed()
  }

  async function fetchRules(): Promise<void> {
    rules.value = await apiClient.get<BankTypeRule[]>('/banking/type-rules')
  }

  /** What a rule written by hand would type, nothing written; `replacing` is the rule it edits. */
  function previewRule(rule: BankTypeRuleWrite, replacing: string | null = null): Promise<BankTypeRulePreview> {
    const query = replacing ? `?replacing=${encodeURIComponent(replacing)}` : ''
    return apiClient.post<BankTypeRulePreview>(`/banking/type-rules/preview${query}`, rule)
  }

  /** Writes a rule by hand, in place of `replacing` when it edits one (it comes back under a new id). */
  async function writeRule(rule: BankTypeRuleWrite, replacing: string | null = null): Promise<BankTypeRule> {
    const saved = replacing
      ? await apiClient.put<BankTypeRule>(`/banking/type-rules/${encodeURIComponent(replacing)}`, rule)
      : await apiClient.post<BankTypeRule>('/banking/type-rules', rule)
    changed()
    // Read again whole: a new rule can take operations from the others.
    await fetchRules()
    return saved
  }

  function replaceRule(ruleId: string, rule: BankTypeRule): void {
    if (rules.value) rules.value = rules.value.map((other) => (other.id === ruleId ? rule : other))
  }

  /**
   * Gives a rule another type, shown at once: it comes back under a new id.
   * What it reaches then is the server's to count.
   */
  async function retypeRule(ruleId: string, type: CashflowType): Promise<BankTypeRule> {
    const before = rules.value?.find((rule) => rule.id === ruleId)
    if (before) replaceRule(ruleId, { ...before, type })
    try {
      const rule = await apiClient.patch<BankTypeRule>(`/banking/type-rules/${encodeURIComponent(ruleId)}`, { type })
      replaceRule(ruleId, rule)
      changed()
      return rule
    } catch (e) {
      if (before) replaceRule(ruleId, before)
      throw e
    }
  }

  /** Drops a rule from the list at once; it comes back where it was if the API fails. */
  async function deleteRule(ruleId: string): Promise<void> {
    const index = rules.value?.findIndex((rule) => rule.id === ruleId) ?? -1
    const removed = index >= 0 ? rules.value![index] : undefined
    if (removed) rules.value = rules.value!.filter((rule) => rule.id !== ruleId)
    try {
      await apiClient.delete(`/banking/type-rules/${encodeURIComponent(ruleId)}`)
    } catch (e) {
      if (removed && rules.value && !rules.value.some((rule) => rule.id === ruleId)) {
        rules.value = [...rules.value.slice(0, index), removed, ...rules.value.slice(index)]
      }
      throw e
    }
    changed()
  }

  async function fetchSeparations(): Promise<void> {
    separations.value = await apiClient.get<BankLabelSeparation[]>('/banking/label-separations')
  }

  /** What separating this operation's label would withdraw, nothing written. */
  function previewSeparation(transactionId: string): Promise<BankLabelSeparationPreview> {
    return apiClient.get<BankLabelSeparationPreview>(
      `/banking/transactions/${encodeURIComponent(transactionId)}/separation`,
    )
  }

  /** Separates this operation's label: each of its operations asks alone, and its rule from an answer goes. */
  async function separateLabel(transactionId: string): Promise<BankLabelSeparation> {
    const separation = await apiClient.post<BankLabelSeparation>(
      `/banking/transactions/${encodeURIComponent(transactionId)}/separation`,
    )
    if (separations.value && !separations.value.some((other) => other.id === separation.id)) {
      separations.value = [...separations.value, separation]
    }
    // The rule it withdrew leaves the list too.
    rules.value = null
    changed()
    return separation
  }

  /** Regroups a label: gone from the list at once, back where it was if the API fails. */
  async function regroupLabel(separationId: string): Promise<void> {
    const index = separations.value?.findIndex((separation) => separation.id === separationId) ?? -1
    const removed = index >= 0 ? separations.value![index] : undefined
    if (removed) separations.value = separations.value!.filter((separation) => separation.id !== separationId)
    try {
      await apiClient.delete(`/banking/label-separations/${encodeURIComponent(separationId)}`)
    } catch (e) {
      if (removed && separations.value && !separations.value.some((separation) => separation.id === separationId)) {
        separations.value = [...separations.value.slice(0, index), removed, ...separations.value.slice(index)]
      }
      throw e
    }
    changed()
  }

  /** The operations one answer would type: exactly what the question counts. */
  function fetchFlowGroup(transactionId: string): Promise<BankTransactionItem[]> {
    return apiClient.get<BankTransactionItem[]>(
      `/banking/transactions/${encodeURIComponent(transactionId)}/flow-group`,
    )
  }

  /** Every answer still in force, newest first. */
  function fetchHistory(): Promise<BankHistoryItem[]> {
    return apiClient.get<BankHistoryItem[]>('/banking/history')
  }

  /** Withdraws one answer: the operations read as they did before it. */
  /** Keep a deposit nothing faces out of that list; the id its history entry undoes it by. */
  async function hideContribution(contributionId: string): Promise<string> {
    const { id } = await apiClient.post<{ id: string }>('/banking/hidden-contributions', { contribution_id: contributionId })
    changed()
    return id
  }

  async function undoAnswer(item: Pick<BankHistoryItem, 'kind' | 'id'>): Promise<void> {
    await apiClient.delete(`/banking/history/${item.kind}/${encodeURIComponent(item.id)}`)
    changed()
  }

  /** Every open question, heaviest first; the year narrows the list, never the years offered. */
  async function fetchReviewQueue(year: number | null = null): Promise<void> {
    queueYear.value = year
    const revision = bank.dataRevision
    const answer = await apiClient.get<BankReviewQueue>(
      year === null ? '/banking/review-queue' : `/banking/review-queue?year=${year}`,
    )
    // A slower answer for another year never replaces the one asked last.
    if (queueYear.value === year) queueRead.value = { queue: answer, revision }
  }

  function changed(): void {
    bank.operationsRead()
  }

  function reset(): void {
    rules.value = null
    separations.value = null
    queueRead.value = null
    queueYear.value = null
  }

  return {
    rules, queue, queueWaiting, queueYear, setType, answerFlow, clearOverride, fetchRules, previewRule, writeRule, retypeRule,
    deleteRule, fetchFlowGroup, separations, fetchSeparations, previewSeparation, separateLabel, regroupLabel,
    fetchHistory, hideContribution, undoAnswer, fetchReviewQueue, reset,
  }
})
