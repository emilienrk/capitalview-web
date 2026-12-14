<script setup lang="ts">
import { computed } from 'vue'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import VChart from 'vue-echarts'
import type { AccountHistorySnapshotResponse } from '@/types'
import { useChartResize } from '@/composables/useChartResize'
import { chartAnimation, chartLoading, useChartTheme } from '@/composables/useChartTheme'
import { useChartMeasure } from '@/composables/useChartMeasure'
import { usePrivacyMode } from '@/composables/usePrivacyMode'
import ChartMeasureOverlay from './ChartMeasureOverlay.vue'

use([CanvasRenderer, LineChart, GridComponent, TooltipComponent])

const props = defineProps<{
  history: AccountHistorySnapshotResponse[]
  loading?: boolean
}>()

const { chartRef, containerRef, canRenderChart, containerWidth } = useChartResize()
const chartTheme = useChartTheme()
const { privacyMode } = usePrivacyMode()
const loadingOptions = computed(() => chartLoading(chartTheme.value))

const sortedHistory = computed<AccountHistorySnapshotResponse[]>(() => {
  return [...props.history].sort((a, b) =>
    new Date(a.snapshot_date).getTime() - new Date(b.snapshot_date).getTime()
  )
})

const { measure, measuring } = useChartMeasure({
  chartRef,
  containerRef,
  values: () => sortedHistory.value.map((row) => Number(row.total_value)),
  dates: () => sortedHistory.value.map((row) => row.snapshot_date),
})

const option = computed(() => {
  // Read here, not only inside the formatters: ECharts calls those later, so
  // toggling privacy would otherwise leave the drawn axis unmasked.
  const hidden = privacyMode.value
  const theme = chartTheme.value
  const textColor = theme.text
  const gridColor = theme.grid
  const lineColor = theme.categorical[0]

  const dates = sortedHistory.value.map((row) => row.snapshot_date)
  const values = sortedHistory.value.map((row) => Number(row.total_value))

  const isSmall = containerWidth.value < 640
  const labelDivisor = isSmall ? 6 : 12
  const xAxisInterval = dates.length <= (isSmall ? 15 : 40) ? 0 : Math.max(0, Math.floor(dates.length / labelDivisor) - 1)

  return {
    ...chartAnimation(),
    backgroundColor: 'transparent',
    textStyle: { fontFamily: theme.fontFamily },
    grid: {
      top: 14,
      left: isSmall ? 32 : 38,
      right: isSmall ? 4 : 12,
      bottom: 22,
    },
    xAxis: {
      type: 'category',
      data: dates,
      boundaryGap: false,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        color: textColor,
        fontSize: 11,
        interval: xAxisInterval,
        hideOverlap: true,
        formatter: (val: string) => {
          const d = new Date(val)
          if (Number.isNaN(d.getTime())) return val
          return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })
        },
      },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      axisLabel: {
        color: textColor,
        fontSize: 11,
        // One decimal, dropped when it is zero: rounded to the thousand, two
        // neighbouring ticks could both read "12k €".
        formatter: (val: number) =>
          hidden ? '' : Math.abs(val) >= 1000
            ? `${(val / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}k €`
            : `${Math.round(val)} €`,
      },
      splitLine: { lineStyle: { color: gridColor } },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    tooltip: {
      show: !measuring.value,
      trigger: 'axis',
      confine: true,
      backgroundColor: theme.tooltipBg,
      borderColor: theme.tooltipBorder,
      textStyle: { color: theme.tooltipText, fontSize: 12, fontFamily: theme.fontFamily },
      formatter: (params: Array<{ axisValue: string; value: number }>) => {
        const p = params[0]
        if (!p) return ''

        const date = new Date(p.axisValue).toLocaleDateString('fr-FR', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })

        const value = Number(p.value).toLocaleString('fr-FR', {
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        })

        return `<div style="font-weight:600;margin-bottom:6px">${date}</div><div>Valeur : <span style="font-weight:700">${hidden ? '•••' : `${value} €`}</span></div>`
      },
    },
    series: [
      {
        name: 'Valeur',
        type: 'line',
        data: values,
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 2.5, color: lineColor },
        itemStyle: { color: lineColor },
        areaStyle: { opacity: 0.12, color: lineColor },
      },
    ],
  }
})
</script>

<template>
  <div ref="containerRef" class="relative w-full h-64" style="touch-action: pan-y;">
    <VChart
      v-if="canRenderChart"
      ref="chartRef"
      :option="option"
      :loading="loading"
      :loading-options="loadingOptions"
      autoresize
      class="w-full h-full"
    />
    <ChartMeasureOverlay :measure="measure" />
  </div>
</template>