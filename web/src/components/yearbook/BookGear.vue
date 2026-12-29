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
            <th scope="row" :style="{ '--share': `${(g.photos / maxPhotos) * 100}%` }">
              <span v-tooltip.overflow="g.name" class="bg-name">{{ g.name }}</span>
            </th>
            <td :class="{ top: g === t.most }">{{ count(g.photos) }}</td>
            <td v-if="book.finals" :class="{ top: g === t.best }">{{ count(g.finals) }}</td>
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
import { photoCountText, ui } from '../../composables/uiText'
import { count, leader, type YearBookData } from '../../utils/yearBook'
import BookWall from './BookWall.vue'

const props = defineProps<{ book: YearBookData }>()
const ROWS = 5
const maxPhotos = computed(() => Math.max(props.book.cameras[0]?.photos ?? 0, props.book.lenses[0]?.photos ?? 0, 1))

const top = (by: 'photos' | 'finals' | 'once') => leader(main.value, (g) => g[by])
// 只有一支镜头时比的是机身
const main = computed(() => (props.book.lenses.length > 1 || !props.book.cameras.length ? props.book.lenses : props.book.cameras))

const title = computed(() => {
  const { cameras, lenses } = props.book
  if (!lenses.length) return ui('用过 {0} 台机身', cameras.length)
  return cameras.length ? ui('用过 {0} 台机身和 {1} 支镜头', cameras.length, lenses.length) : ui('用过 {0} 支镜头', lenses.length)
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
      const shown = list.length === ROWS + 1 ? list.length : ROWS
      const rest = list.slice(shown)
      return {
        head,
        rows: list.slice(0, shown),
        most: leader(list, (g) => g.photos),
        best: leader(list, (g) => g.finals),
        rest: { kinds: rest.length, photos: rest.reduce((n, g) => n + g.photos, 0), finals: rest.reduce((n, g) => n + g.finals, 0) },
      }
    }),
)
const prints = computed(() => {
  const [most, best] = [top('photos'), top('finals')]
  return main.value.filter((g) => g.pick).map((g) => {
    const tags = [
      g === most ? ui('拍得最多：{0} 张', count(g.photos)) : '',
      g === best ? ui('成片最多：{0} 张', count(g.finals)) : '',
    ].filter(Boolean)
    return { id: g.pick, caption: [g.name, tags.join(' · ') || photoCountText(g.photos)] }
  })
})
</script>

<style scoped>
.bg-tables {
  flex: none;
  width: min(44%, 640px);
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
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
}

/* 第一名的数字标出来；并列时都不标 */
.bg-table .top {
  color: var(--g-accent);
  font-weight: 600;
}

/* 名字后面垫一条浅色，长度按张数的比例 */
.bg-table tbody th {
  background: linear-gradient(color-mix(in oklab, var(--g-accent) 15%, transparent) 0 0) left / var(--share, 0%) calc(100% - 6px) no-repeat;
}

.bg-name {
  display: block;
  padding: 0 8px;
  overflow: hidden;
  line-height: clamp(34px, 4.8vh, 46px);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bg-rest {
  color: var(--yb-soft);
}

.bg-table .bg-rest th,
.bg-table thead th:first-child {
  padding-left: 8px;
  line-height: 40px;
}

.bg-tables .yb-note {
  margin-top: 18px;
}

.yb-flow .bg-tables {
  width: 100%;
}

/* 窄屏型号换行显示，截断后分不清是哪支 */
.yb-flow .bg-name {
  padding: 7px 8px;
  line-height: 24px;
  overflow-wrap: anywhere;
  white-space: normal;
}

.yb-flow .bg-table thead th:not(:first-child),
.yb-flow .bg-table td {
  width: 3.6em;
}
</style>
