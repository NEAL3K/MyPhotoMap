<template>
  <template v-if="isEnglish">
    <span><b>{{ stats.photos }}</b> {{ stats.photos === 1 ? 'photo' : 'photos' }}</span>
    <span><b>{{ stats.days }}</b> {{ stats.days === 1 ? 'day' : 'days' }} with photos</span>
    <span>Longest streak <b>{{ stats.streak }}</b> {{ stats.streak === 1 ? 'day' : 'days' }}</span>
    <span>Daily high <b>{{ high }}</b><template v-if="dated"> ({{ topDay }})</template><slot /></span>
  </template>
  <template v-else>
    <span>共 <b>{{ stats.photos }}</b> 张</span>
    <span>拍摄 <b>{{ stats.days }}</b> 天</span>
    <span>最长连续 <b>{{ stats.streak }}</b> 天</span>
    <span>单日最多 <b>{{ high }}</b> 张<template v-if="dated">（{{ topDay }}）</template><slot /></span>
  </template>
</template>

<script setup lang="ts">
/** 一年的四个统计，日期面板和「年度画册」页共用。排成一行还是一列由外层决定。插槽跟在最后一项后面 */
import { computed } from 'vue'
import { isEnglish } from '../../composables/uiText'
import type { YearGroup } from '../../utils/groupPhotosByDate'
import { dayText } from '../../utils/yearBook'
import { yearStats } from '../../utils/yearStats'

const props = defineProps<{
  year: YearGroup
  /** 单日最多后面写是哪一天 */
  dated?: boolean
}>()
const stats = computed(() => yearStats(props.year))
const high = computed(() => stats.value.top?.photos.length ?? 0)
const topDay = computed(() => (stats.value.top ? dayText(stats.value.top.fullDate) : ''))
</script>

<style scoped>
b {
  color: var(--g-accent);
  font-weight: 400;
  font-size: 17px;
}
</style>
