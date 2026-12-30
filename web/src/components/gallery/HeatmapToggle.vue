<template>
    <button ref="button" type="button" class="hm-toggle" :aria-expanded="expanded" :aria-label="label"
        v-tooltip="label" @click="toggle">
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor"
            stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3" y="5" width="18" height="16" rx="3" />
            <path d="M7 3v4m10-4v4M3 10h18" />
            <path v-if="expanded" d="m9 17 3-3 3 3" />
            <path v-else d="m9 14 3 3 3-3" />
        </svg>
    </button>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { matches } from '../../composables/shortcuts'
import { ui } from '../../composables/uiText'

const expanded = defineModel<boolean>({ required: true })
const button = ref<HTMLButtonElement>()
const label = computed(() => expanded.value ? ui('收起拍摄热力图') : ui('展开拍摄热力图'))
function toggle() {
    expanded.value = !expanded.value
}

function onKey(e: KeyboardEvent) {
    if (!matches(e, 'gallery.heatmap') || e.defaultPrevented || e.repeat || e.isComposing || e.shiftKey) return
    if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return
    if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"], .filter-float')) return
    e.preventDefault()
    if (!expanded.value && button.value && button.value.getBoundingClientRect().top < 0) {
        window.scrollTo({ top: 0, behavior: 'instant' })
    }
    toggle()
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<style scoped>
.hm-toggle {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    color: var(--g-text-muted);
    cursor: pointer;
}
.hm-toggle:hover,
.hm-toggle[aria-expanded="true"] {
    color: var(--g-accent);
    background: color-mix(in srgb, var(--g-accent) 14%, transparent);
}
.hm-toggle:focus-visible {
    outline: 2px solid var(--g-accent);
    outline-offset: 2px;
}
</style>
