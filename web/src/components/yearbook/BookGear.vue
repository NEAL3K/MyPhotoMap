<template>
  <h2 class="yb-title">{{ title }}</h2>
  <div class="yb-split">
    <div class="bg-tables">
      <table v-for="t in tables" :key="t.head" class="bg-table">
        <thead>
          <tr><th scope="col">{{ t.head }}</th><th scope="col">{{ ui('张数') }}</th><th v-if="book.finals" scope="col">{{ ui('成片') }}</th></tr>
        </thead>
        <tbody>
          <tr v-for="g in t.rows" :key="g.name">
            <th scope="row">
              <span v-tooltip.overflow="g.name" class="bg-name">{{ g.name }}</span>
              <span class="bg-bar" :style="{ width: `${(g.photos / t.rows[0].photos) * 100}%` }"></span>
            </th>
            <td>{{ count(g.photos) }}</td>
            <td v-if="book.finals">{{ count(g.finals) }}</td>
          </tr>
          <tr v-if="t.rest.kinds" class="bg-rest">
            <th scope="row">{{ ui('另有 {0} 种', t.rest.kinds) }}</th>
            <td>{{ count(t.rest.photos) }}</td>
            <td v-if="book.finals">{{ count(t.rest.finals) }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="onceNote" class="yb-note">{{ onceNote }}</p>
    </div>
    <BookWall :items="prints" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ui } from '../../composables/uiText'
import { count, leader, type YearBookData, type YearGear } from '../../utils/yearBook'
import BookWall from './BookWall.vue'

const props = defineProps<{ book: YearBookData }>()
const ROWS = 5

const top = (by: 'photos' | 'finals' | 'once') => leader(main.value, (g) => g[by])
// 只有一支镜头时比的是机身
const main = computed(() => (props.book.lenses.length > 1 || !props.book.cameras.length ? props.book.lenses : props.book.cameras))

const title = computed(() => {
  const most = top('photos')
  const best = top('finals')
  if (!most) return ui('器材')
  return best && best !== most ? ui('{0}拍得最多，{1}成片最多', spaced(most.name), spaced(best.name)) : ui('{0}用得最多', spaced(most.name))
})
const onceNote = computed(() => {
  const once = top('once')
  return once && once !== top('photos') ? ui('每组连拍只算一张时，{0}用得最多', spaced(once.name)) : ''
})
// 西文型号和后面的汉字之间空一格
const spaced = (name: string) => (/[\x21-\x7e]$/.test(name) ? `${name} ` : name)

const tables = computed(() =>
  [{ head: ui('机身'), list: props.book.cameras }, { head: ui('镜头'), list: props.book.lenses }]
    .filter((t) => t.list.length)
    .map(({ head, list }) => {
      const rest = list.slice(ROWS)
      return {
        head,
        rows: list.slice(0, ROWS),
        rest: { kinds: rest.length, photos: rest.reduce((n, g) => n + g.photos, 0), finals: rest.reduce((n, g) => n + g.finals, 0) },
      }
    }),
)
const prints = computed(() => {
  const best = main.value.filter((g) => g.pick)
  return best.map((g) => ({ id: g.pick, caption: [g.name] }))
})
</script>

<style scoped>
.bg-tables {
  flex: none;
  width: min(44%, 640px);
}

.bg-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 18px;
}

.bg-table + .bg-table {
  margin-top: clamp(16px, 4vh, 40px);
}

.bg-table th {
  padding: 0;
  font-weight: 400;
  text-align: left;
}

.bg-table thead th {
  font-size: 16px;
  line-height: 32px;
  color: var(--yb-soft);
}

.bg-table thead th:not(:first-child),
.bg-table td {
  width: 5em;
  padding: 0 0 0 12px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.bg-table td {
  vertical-align: top;
  line-height: 28px;
}

.bg-name {
  display: block;
  overflow: hidden;
  line-height: 28px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bg-bar {
  display: block;
  min-width: 2px;
  height: 5px;
  margin-bottom: clamp(4px, 1.2vh, 12px);
  background: var(--g-month);
}

.bg-rest {
  color: var(--yb-soft);
}

.bg-tables .yb-note {
  margin-top: 18px;
}

.yb-flow .bg-tables {
  width: 100%;
}
</style>
