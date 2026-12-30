<template>
  <div class="fd">
    <div class="fd-head">
      <span class="fd-title">{{ ui('文件夹') }}</span>
      <button type="button" class="fd-clear" :style="hasFolders ? undefined : { visibility: 'hidden' }" :tabindex="hasFolders ? 0 : -1" @click="clearFolders">{{ ui('清空') }}</button>
    </div>

    <FilterSearch v-model="query" :placeholder="ui('搜索文件夹…')" :label="ui('搜索文件夹')" />

    <div v-if="searching" class="fd-list">
      <FilterHeading>{{ ui('搜索结果') }}</FilterHeading>
      <CheckList :rows="resultRows" fixed :list-label="ui('搜索结果')" :empty-text="ui('没有匹配的文件夹。')" @toggle="toggle" />
      <p v-if="truncated" class="fd-more">{{ ui('仅显示前 {0} 项，请缩小关键词。', RESULT_LIMIT) }}</p>
    </div>

    <div v-else class="fd-list is-tree">
      <CheckList
        tree
        :rows="treeRows"
        fixed
        :list-label="ui('按文件夹选择')"
        :empty-text="ui('没有已扫描的文件夹。')"
        @toggle="toggle"
        @toggle-open="toggleExpand"
        @activate="toggleExpand"
      />
    </div>

    <FilterTip v-if="!scope">{{ tip ?? ui('勾选文件夹即包含其下子文件夹；多项满足任一即可；不选表示不限。') }}</FilterTip>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../../composables/uiText'
/**
 * 文件夹编辑浮层：单列三态树，按已扫描图库分组，支持任意层级子目录。
 * 复用 CheckList（tree 模式）、FilterSearch、FilterHeading、FilterTip 与 treeSelection 三态引擎。
 * - 点箭头或文件夹名只展开 / 收起，勾选只通过行首复选框。
 * - 勾上级即包含其下全部子文件夹，部分子项勾选显示半选，勾满自动收拢为上级。
 * - 搜索覆盖所有层级，结果带完整路径并可直接勾选，清空搜索恢复原展开状态。
 * - 0 张的项变灰不可点、排到后面；已勾选的仍可取消。
 */
import { computed, reactive, watch } from 'vue'
import { zeroLast, type CheckRow, type CheckState } from '../../../utils/checkList'
import { buildFolderTree, folderStates, toggleFolderNode } from '../../../utils/folderSelection'
import type { LibraryFolderTree, PhotoFilter } from '../../../utils/suggestionsApi'
import type { TreeNode } from '../../../utils/treeSelection'
import CheckList from './CheckList.vue'
import FilterHeading from './FilterHeading.vue'
import FilterSearch from './FilterSearch.vue'
import FilterTip from './FilterTip.vue'

const RESULT_LIMIT = 200
const SEP = ' › '

const props = defineProps<{
  filter: PhotoFilter
  folders: LibraryFolderTree[]
  /** 换掉底部的说明（不用来筛选照片时） */
  tip?: string
  /** 用来选范围（如识别人物），不是筛选条件：不显示「不选表示不限」那句 */
  scope?: boolean
}>()

const emit = defineEmits<{ (e: 'change', next: PhotoFilter): void }>()

const query = defineModel<string>('query', { default: '' })
const expanded = reactive<Record<string, boolean>>({})

const hasFolders = computed(() => !!props.filter.folders?.length)
const searching = computed(() => !!query.value.trim())

const tree = computed(() => buildFolderTree(props.folders))
const states = computed(() => folderStates(tree.value, props.filter.folders))
const stateOf = (n: TreeNode): CheckState => states.value.get(n.key) ?? 'none'

// 首次拿到数据时，展开包含已勾或半选节点的分支，方便一眼看到当前选中的文件夹
let seeded = false
watch(
  () => tree.value,
  (t) => {
    if (seeded || !t.roots.length) return
    seeded = true
    for (const n of t.byKey.values()) {
      if (stateOf(n) !== 'none') {
        for (let p = n.parent; p; p = p.parent) expanded[p.key] = true
      }
    }
  },
  { immediate: true },
)

function toggleExpand(key: string) {
  expanded[key] = !expanded[key]
}

function toggle(key: string) {
  emit('change', toggleFolderNode(tree.value, props.filter, key))
}

function clearFolders() {
  const next: PhotoFilter = { ...props.filter }
  delete next.folders
  emit('change', next)
}

const treeRows = computed<CheckRow[]>(() => {
  const rows: CheckRow[] = []
  const visit = (nodes: TreeNode[], depth: number) => {
    for (const n of zeroLast(nodes, (x) => ({ count: x.count, state: stateOf(x) }))) {
      const expandable = n.children.length > 0
      const open = expandable && !!expanded[n.key]
      rows.push({
        key: n.key,
        label: n.label,
        count: n.count,
        state: stateOf(n),
        depth,
        hasChildren: expandable,
        open,
        activate: expandable,
      })
      if (open) visit(n.children, depth + 1)
    }
  }
  visit(tree.value.roots, 0)
  return rows
})

// 搜索覆盖所有层级；多个词时每个词都要出现在完整路径里，且至少一个词命中自身名称
const resultAll = computed(() => {
  const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const out: { node: TreeNode; path: string[] }[] = []
  const walk = (n: TreeNode, path: string[]) => {
    const own = n.label.toLowerCase()
    const full = [...path, n.label].join(' ').toLowerCase()
    if (n.identity != null && words.every((w) => full.includes(w)) && words.some((w) => own.includes(w))) {
      out.push({ node: n, path })
    }
    for (const c of n.children) walk(c, [...path, n.label])
  }
  for (const r of tree.value.roots) walk(r, [])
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
.fd {
  /* 列表高度跟随浮层可用高度缩放（--fp-avail 由 AlbumFields 的浮层定位写入） */
  --cl-h: clamp(160px, calc(var(--fp-avail, 9999px) - 220px), 300px);

  width: 460px;
  max-width: 100%;
  display: grid;
  gap: 10px;
}

.fd-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.fd-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--p-text);
}

.fd-clear {
  min-height: 28px;
  padding: 0 8px;
  font-size: 13px;
  color: var(--p-muted);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.fd-clear:hover {
  color: var(--p-text);
}

.fd-clear:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.fd-list {
  min-width: 0;
  display: grid;
  gap: 6px;
  align-content: start;
}

/* 没有「搜索结果」那行标题，列表相应高一些，搜索前后浮层总高不变（标题 18px + 间距 6px） */
.fd-list.is-tree :deep(.cl-fixed) {
  height: calc(var(--cl-h) + 24px);
}

.fd-more {
  margin: 0;
  font-size: 12px;
  color: var(--p-muted);
}
</style>
