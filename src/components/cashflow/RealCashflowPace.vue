<script setup lang="ts">
/**
 * The month in progress against the recent months, day by day: what has gone
 * out so far, what the median month had spent by the same day, and where the
 * month is heading. The one figure worth reading before the month is over.
 */
import { computed } from 'vue'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import VChart from 'vue-echarts'

import { useChartResize } from '@/composables/useChartResize'
import { useChartTools, useWithoutRecurring } from '@/composables/useChartTools'
import { chartAnimation, mixColor, useChartTheme } from '@/composables/useChartTheme'
import { useFormatters } from '@/composables/useFormatters'
import { usePrivacyMode } from '@/composables/usePrivacyMode'
import { operationsSearch } from '@/utils/ledger'
import type { RealCashflowCurrent, RealCashflowPace, RealCashflowUpcoming } from '@/types'

use([CanvasRenderer, LineChart, GridComponent, TooltipComponent])

const props = defineProps<{
  data: RealCashflowCurrent
  isDark?: boolean
  /** Figures above the curve at every width, for a narrow column. */
  stacked?: boolean
  /** Two lines of figures and no link: the host puts the operations in its header, the detail is there. */
  compact?: boolean
}>()

const { formatCurrency } = useFormatters()
const { maskValue, privacyMode } = usePrivacyMode()
const { chartRef, containerRef, canRenderChart } = useChartResize()
const chartTheme = useChartTheme()
const { downloadPng } = useChartTools(chartRef)
const withoutRecurring = useWithoutRecurring()

/** What the figures and curves read: everything, or the recurring payments left out (R57). */
const pace = computed<RealCashflowPace>(() =>
  withoutRecurring.value && props.data.without_recurring ? props.data.without_recurring : props.data,
)
const leftOut = computed(() => pace.value !== props.data)

defineExpose({ download: () => downloadPng(chartTheme.value.surface) })

// An API older than recurring payments, or income, sends no due dates: nothing to come, not a crash.
const upcoming = computed(() => props.data.upcoming ?? [])
const upcomingIncome = computed(() => props.data.upcoming_income ?? [])

function dueList(dues: RealCashflowUpcoming[]): string {
  return dues.map((due) => `${due.name} le ${Number(due.date.slice(8))} : ${amount(due.amount)}`).join('\n')
}

function amount(value: number | null): string {
  return value === null ? '—' : maskValue(formatCurrency(Number(value), props.data.currency))
}

/** Positive when ahead of the median month at this day. */
const gap = computed(() =>
  pace.value.median_to_date === null ? null : Number(pace.value.spent_to_date) - Number(pace.value.median_to_date),
)

const option = computed(() => {
  const theme = chartTheme.value
  const textColor = theme.text
  const gridColor = theme.grid
  const format = (value: number) => (privacyMode.value ? '•••' : formatCurrency(value, props.data.currency))
  return {
    ...chartAnimation(),
    backgroundColor: 'transparent',
    textStyle: { fontFamily: theme.fontFamily },
    grid: { top: 12, left: 8, right: 8, bottom: 20, containLabel: false },
    xAxis: {
      type: 'category',
      data: pace.value.curve.map((point) => point.day),
      axisLabel: { color: textColor, fontSize: 10, interval: 4 },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    yAxis: { type: 'value', show: false, splitLine: { lineStyle: { color: gridColor } } },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: theme.tooltipBg,
      borderColor: theme.tooltipBorder,
      textStyle: { color: theme.tooltipText, fontSize: 12, fontFamily: theme.fontFamily },
      formatter: (params: Array<{ dataIndex: number }>) => {
        const point = pace.value.curve[params[0]?.dataIndex ?? -1]
        if (!point) return ''
        const spent = point.spent === null ? '' : `<div>Ce mois : <strong>${format(Number(point.spent))}</strong></div>`
        const typical = point.median === null ? '' : `<div>Mois médian : <strong>${format(Number(point.median))}</strong></div>`
        return `<div style="font-weight:600;margin-bottom:4px">Au ${point.day}</div>${spent}${typical}`
      },
    },
    series: [
      {
        name: 'Mois médian',
        type: 'line',
        showSymbol: false,
        smooth: true,
        lineStyle: { width: 1.5, type: 'dashed', color: textColor },
        areaStyle: { color: mixColor(theme.neutral, 'transparent', 12) },
        data: pace.value.curve.map((point) => (point.median === null ? null : Number(point.median))),
      },
      {
        name: 'Ce mois',
        type: 'line',
        showSymbol: false,
        smooth: true,
        lineStyle: { width: 2.5, color: theme.negative },
        data: pace.value.curve.map((point) => (point.spent === null ? null : Number(point.spent))),
      },
    ],
  }
})
</script>

<template>
  <div class="grid grid-cols-1 gap-4 items-center" :class="stacked ? '' : 'lg:grid-cols-5'">
    <div class="space-y-2" :class="stacked ? '' : 'lg:col-span-2'">
      <p class="text-2xl font-bold tabular-nums text-text-main dark:text-text-dark-main">
        {{ amount(pace.spent_to_date) }}
        <span class="text-sm font-medium text-text-muted dark:text-text-dark-muted">
          dépensés au {{ data.day }}<template v-if="leftOut">, hors récurrents</template>
        </span>
      </p>
      <template v-if="compact">
        <p v-if="gap !== null" class="text-sm text-text-muted dark:text-text-dark-muted">
          <span class="font-semibold tabular-nums">{{ gap > 0 ? '+' : '−' }}{{ amount(Math.abs(gap)) }}</span>
          face au mois médian
        </p>
        <p v-if="pace.projection !== null" class="text-sm text-text-muted dark:text-text-dark-muted">
          Fin estimée <strong class="tabular-nums text-text-main dark:text-text-dark-main">{{ amount(pace.projection) }}</strong>
        </p>
      </template>
      <!-- The median's own amount is the dashed curve: only the gap is spelled out. -->
      <p v-if="!compact && gap !== null" class="text-sm text-text-muted dark:text-text-dark-muted">
        <span class="font-semibold tabular-nums">{{ gap > 0 ? '+' : '−' }}{{ amount(Math.abs(gap)) }}</span>
        face à un mois médian au même jour
      </p>
      <p v-if="!compact && pace.projection !== null" class="text-sm text-text-main dark:text-text-dark-main">
        Fin de mois estimée : <strong class="tabular-nums">{{ amount(pace.projection) }}</strong>
        <span v-if="pace.median_month !== null" class="text-text-muted dark:text-text-dark-muted">
          · médian {{ amount(pace.median_month) }}
        </span>
      </p>
      <!-- An income still to come lowers nothing above: it only shares the footnote line. -->
      <p
        v-if="!compact && ((!leftOut && (Number(data.pending_to_date) || upcoming.length)) || upcomingIncome.length)"
        class="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-text-muted dark:text-text-dark-muted"
      >
        <span v-if="!leftOut && Number(data.pending_to_date)">dont {{ amount(data.pending_to_date) }} en attente</span>
        <span v-if="!leftOut && upcoming.length" :title="dueList(upcoming)">
          {{ upcoming.length }} prélèvement{{ upcoming.length > 1 ? 's' : '' }} à venir, {{ amount(data.upcoming_amount) }}
        </span>
        <span v-if="upcomingIncome.length" :title="dueList(upcomingIncome)">
          {{ upcomingIncome.length }} revenu{{ upcomingIncome.length > 1 ? 's' : '' }} à recevoir, {{ amount(data.upcoming_income_amount) }}
        </span>
      </p>
      <router-link
        v-if="!compact"
        :to="operationsSearch({ preset: 'month', direction: 'out', types: ['EXPENSE'], includePending: true })"
        class="inline-block text-sm font-medium text-primary hover:underline"
      >
        Dépenses du mois
      </router-link>
    </div>
    <div ref="containerRef" class="w-full" :class="[compact ? 'h-28' : 'h-36', stacked ? '' : 'lg:col-span-3']">
      <VChart v-if="canRenderChart" ref="chartRef" :option="option" autoresize class="w-full h-full" />
    </div>
  </div>
</template>
