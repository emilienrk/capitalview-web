<script setup lang="ts">
export interface SelectOption {
  label: string
  value: string | number
  disabled?: boolean
}

interface Props {
  modelValue: string | number | undefined
  label?: string
  options: SelectOption[]
  placeholder?: string
  error?: string
  disabled?: boolean
  required?: boolean
  id?: string
  /** `sm` sits at a small button's height, in a row of actions. */
  size?: 'sm' | 'md'
}

const props = withDefaults(defineProps<Props>(), {
  placeholder: 'Sélectionner...',
  disabled: false,
  required: false,
  size: 'md',
})

const emit = defineEmits<{
  'update:modelValue': [value: string | number | undefined]
}>()

function onChange(event: Event): void {
  const target = event.target as HTMLSelectElement
  const value = target.value
  emit('update:modelValue', value === '' ? undefined : value)
}
</script>

<template>
  <div class="space-y-1.5">
    <label
      v-if="props.label"
      :for="props.id"
      class="block text-sm font-medium text-text-main dark:text-text-dark-main"
    >
      {{ props.label }}
      <span v-if="props.required" class="text-danger ml-0.5">*</span>
    </label>
    <select
      :id="props.id"
      :value="props.modelValue"
      :disabled="props.disabled"
      :required="props.required"
      @change="onChange"
      :class="[
        // Room on the right for the native arrow, which a long option would run under.
        'w-full border bg-surface dark:bg-surface-dark transition duration-150',
        props.size === 'sm'
          ? 'pl-3 pr-8 py-1.5 text-sm font-semibold rounded-button'
          : 'pl-4 pr-10 py-2.5 rounded-input',
        'text-text-main dark:text-text-dark-main',
        'focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        props.error
          ? 'border-danger focus:ring-danger/20 focus:border-danger'
          : 'border-surface-border dark:border-surface-dark-border',
      ]"
    >
      <option value="" disabled>{{ props.placeholder }}</option>
      <option
        v-for="option in props.options"
        :key="option.value"
        :value="option.value"
        :disabled="option.disabled"
      >
        {{ option.label }}
      </option>
    </select>
    <p v-if="props.error" class="text-xs text-danger mt-1">{{ props.error }}</p>
  </div>
</template>
