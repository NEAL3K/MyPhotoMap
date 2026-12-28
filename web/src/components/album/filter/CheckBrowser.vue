<template>
  <div class="cb" role="group" :aria-label="browseLabel">
    <!-- 搜索：一张列表跨所有层级，显示完整路径，可直接勾选；清空搜索回到浏览状态 -->
    <div v-if="searching" class="cb-single">
      <FilterHeading>{{ ui('搜索结果') }}</FilterHeading>
      <CheckList :rows="resultRows" fixed :list-label="ui('搜索结果')" :empty-text="searchEmptyText" @toggle="emit('toggle', $event)" />
      <p v-if="truncated" class="cb-more">{{ ui('仅显示前 {0} 项，请缩小关键词。', RESULT_LIMIT) }}</p>
    </div>

    <div v-else class="cb-cols">
      <section class="cb-col cb-left" :aria-label="leftTitle">
        <FilterHeading>{{ leftTitle }}</FilterHeading>
        <CheckList
          tree
          :rows="leftRows"
          fixed
          :list-label="leftTitle"
          :empty-text="emptyText"
          @toggle="emit('toggle', $event)"
          @toggle-open="toggleExpand"
          @activate="activate"
        />
      </section>
      <section class="cb-col cb-right" :aria-label="rightTitle">
        <FilterHeading>
          <template v-if="openedNode">
            <span class="cb-ctx" v-tooltip.overflow="openedNode.label">{{ openedNode.label }}</span><span class="cb-ctx-sep">·</span><span class="cb-ctx-tail">{{ rightTitle }}</span>
          </template>
          <template v-else>{{ rightTitle }}</template>
        </FilterHeading>
        <CheckList v-if="openedNode" :rows="rightRows" fixed :list-label="`${rightTitle}：${openedNode.label}`" :empty-text="rightEmptyText" @toggle="emit('toggle', $event)" />
        <div v-else class="cb-hold">
          <p>{{ rightHint }}</p>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../../composables/uiText'
/**
 * 两列分级浏览（地点、器材共用）：左列是可折叠的分级树，右列显示点开的那一项的最末一级。
 * - 点名字 = 展开 / 打开，不是勾选；勾选只通过行首的复选框。点品牌只展开品牌，点相机只在右列打开它的镜头。
 * - 右列在左列没打开任何东西之前留空（一行浅色提示）；两列的宽度和高度固定，打开、关闭都不会让浮层跳动。
 * - 搜索同时覆盖所有层级，结果是一张带完整路径的列表，可直接勾选；清空搜索后展开和打开的位置保持原样。
 * - 勾选是三态（已勾 / 半选 / 未勾），状态由调用方按 treeSelection.ts 算好传进来，这里只上报点击。
 * - 窄窗口（≤ 640px）两列改为上下排。
 */
import { computed, reactive, ref, watch } from 'vue'
import { zeroLast, type CheckRow, type CheckState } from '../../../utils/checkList'
import type { SelectionTree, TreeNode } from '../../../utils/treeSelection'
import CheckList from './CheckList.vue'
import FilterHeading from './FilterHeading.vue'

const RESULT_LIMIT = 200
const SEP = ' › '

const props = defineProps<{
  tree: SelectionTree
  states: Map<string, CheckState>
  /** 最末一级（显示在右列）所在的层级，从 0 起：左列是 0 .. leafDepth-1 层 */
  leafDepth: number
  query: string
  browseLabel: string
  leftTitle: string
  rightTitle: string
  /** 右列未打开任何项时的提示（陈述句） */
  rightHint: string
  /** 打开的项下没有任何末级时 */
  rightEmptyText: string
  /** 没有任何数据时 */
  emptyText: string
  searchEmptyText: string
}>()

const emit = defineEmits<{ (e: 'toggle', key: string): void }>()

const expanded = reactive<Record<string, boolean>>({})
const openedKey = ref<string | null>(null)

const stateOf = (n: TreeNode): CheckState => props.states.get(n.key) ?? 'none'
const depthOf = (n: TreeNode) => {
  let d = 0
  for (let p = n.parent; p; p = p.parent) d++
  return d
}

// 第一次拿到数据时，把带勾选的分支展开，方便一眼看到已选内容；之后展开与打开完全由使用者决定
let seeded = false
watch(
  () => props.tree,
  (tree) => {
    if (seeded || !tree.roots.length) return
    seeded = true
    for (const n of tree.byKey.values()) {
      if (stateOf(n) !== 'none') {
        for (let p = n.parent; p; p = p.parent) if (depthOf(p) < props.leafDepth - 1) expanded[p.key] = true
      }
    }
  },
  { immediate: true },
)

const searching = computed(() => !!props.query.trim())

const openedNode = computed(() => (openedKey.value ? (props.tree.byKey.get(openedKey.value) ?? null) : null))

function toggleExpand(key: string) {
  const node = props.tree.byKey.get(key)
  if (!node) return
  const willOpen = !expanded[key]
  expanded[key] = willOpen
  // 收起的分支里包含当前打开的那一项时，右列一起关闭
  if (!willOpen && openedKey.value) {
    for (let p = props.tree.byKey.get(openedKey.value)?.parent; p; p = p.parent) {
      if (p === node) openedKey.value = null
    }
  }
}

function activate(key: string) {
  const node = props.tree.byKey.get(key)
  if (!node) return
  if (depthOf(node) === props.leafDepth - 1) openedKey.value = openedKey.value === key ? null : key
  else toggleExpand(key)
}

const leftRows = computed<CheckRow[]>(() => {
  const rows: CheckRow[] = []
  const visit = (nodes: TreeNode[], depth: number) => {
    for (const n of zeroLast(nodes, (x) => ({ count: x.count, state: stateOf(x) }))) {
      const opener = depth === props.leafDepth - 1
      const expandable = !opener && n.children.length > 0
      const open = expandable && !!expanded[n.key]
      rows.push({
        key: n.key,
        label: n.label,
        count: n.count,
        state: stateOf(n),
        depth,
        hasChildren: expandable,
        open,
        activate: opener || expandable,
        chevron: opener,
        opened: opener && openedKey.value === n.key,
      })
      if (open) visit(n.children, depth + 1)
    }
  }
  visit(props.tree.roots, 0)
  return rows
})

const rightRows = computed<CheckRow[]>(() => {
  const node = openedNode.value
  if (!node) return []
  return zeroLast(node.children, (x) => ({ count: x.count, state: stateOf(x) })).map((c) => ({ key: c.key, label: c.label, count: c.count, state: stateOf(c) }))
})

// 搜索：节点自己的名字命中；多个词时每个词都要出现在完整路径里，且至少一个词在节点自己的名字里
const resultAll = computed(() => {
  const words = props.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const out: { node: TreeNode; path: string[] }[] = []
  const walk = (n: TreeNode, path: string[]) => {
    const own = n.label.toLowerCase()
    const full = [...path, n.label].join(' ').toLowerCase()
    if (words.every((w) => full.includes(w)) && words.some((w) => own.includes(w))) out.push({ node: n, path })
    for (const c of n.children) walk(c, [...path, n.label])
  }
  for (const r of props.tree.roots) walk(r, [])
  return out
})
const truncated = computed(() => resultAll.value.length > RESULT_LIMIT)
const resultRows = computed<CheckRow[]>(() => {
  const rows = resultAll.value.map(({ node, path }) => ({
    key: node.key,
    label: node.label,
    count: node.count,
    state: stateOf(node),
    pathPrefix: path.length ? `${path.join(SEP)}${SEP}` : undefined,
  }))
  return zeroLast(rows, (r) => r).slice(0, RESULT_LIMIT)
})
</script>

<style scoped>
.cb {
  /* 列表高度：默认 300px；浮层可用高度不够时缩小，最低 160px（--fp-avail 由 AlbumFields 的浮层定位写入） */
  --cl-h: clamp(160px, calc(var(--fp-avail, 9999px) - 220px), 300px);

  min-width: 0;
}

.cb-cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
  gap: 18px;
}

.cb-col,
.cb-single {
  min-width: 0;
  display: grid;
  gap: 6px;
  align-content: start;
}

.cb-ctx {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cb-ctx-sep,
.cb-ctx-tail {
  flex: none;
  white-space: nowrap;
}

.cb-hold {
  box-sizing: border-box;
  height: var(--cl-h);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 18px;
  text-align: center;
  border: 1px dashed var(--p-line);
  border-radius: 8px;
}

.cb-hold p {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--p-muted);
}

.cb-more {
  margin: 0;
  font-size: 12px;
  color: var(--p-muted);
}

@media (max-width: 640px) {
  .cb-cols {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }

  .cb-left {
    --cl-h: 200px;
  }

  .cb-right {
    --cl-h: 160px;
  }
}
</style>
