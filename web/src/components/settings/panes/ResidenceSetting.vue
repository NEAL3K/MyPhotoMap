<template>
  <div class="row row-block">
    <span class="row-label">常驻地</span><HelpTip :text="['只用来判断照片是不是在外地拍的，比如自动识别多日旅行时，要求在常驻地以外。不会显示在别的地方', '没有手动设置时，自动取拍照天数最多的城市；可以设置多个，比如在两个城市生活过']" />
    <p v-if="loadError" class="desc is-error">
      读取失败：{{ loadError }}，<a href="#" class="retry" @click.prevent="load">点击重试</a>
    </p>
    <template v-else-if="state">
      <div v-if="state.cities.length" class="res-chips">
        <span v-for="c in state.cities" :key="c" class="res-chip">
          <span>{{ c }}</span><span class="res-days">{{ daysLabel(c) }}</span>
          <button v-if="state.mode === 'manual'" type="button" class="res-remove" :aria-label="`移除 ${c}`" title="移除"
            :disabled="busy" @click="save(state.cities.filter((x) => x !== c))">×</button>
        </span>
      </div>
      <p class="desc">
        <template v-if="state.mode === 'auto'">
          {{ state.inferred ? '自动推断：拍照天数最多的城市' : '图库里还没有带城市和拍摄日期的照片，暂时推断不出常驻地' }}
        </template>
        <template v-else>
          手动设置<template v-if="state.inferred">，自动推断的是 {{ state.inferred.city }}</template>
          · <a href="#" class="retry" @click.prevent="!busy && save(null)">恢复自动</a>
        </template>
      </p>
      <form class="res-add" autocomplete="off" @submit.prevent="add">
        <input v-model="draft" class="text-input" type="text" list="residence-city-options" placeholder="添加城市"
          spellcheck="false" aria-label="添加常驻城市" :disabled="busy" />
        <datalist id="residence-city-options">
          <option v-for="c in options" :key="c.city" :value="c.city">{{ c.days }} 天</option>
        </datalist>
        <button type="submit" class="act-btn" :disabled="busy || !draft.trim()">添加</button>
      </form>
      <p v-if="msg" class="desc" :class="{ 'is-error': msgError }">{{ msg }}</p>
    </template>
    <p v-else class="desc">加载中…</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import HelpTip from '../HelpTip.vue'

type CityDays = { city: string; days: number; photos: number }
type Residence = { mode: 'auto' | 'manual'; cities: string[]; inferred: CityDays | null; candidates: CityDays[] }

const state = ref<Residence | null>(null)
const loadError = ref('')
const busy = ref(false)
const draft = ref('')
const msg = ref('')
const msgError = ref(false)

const daysByCity = computed(() => new Map((state.value?.candidates ?? []).map((c) => [c.city, c.days])))
// 下拉候选：图库里的城市（按拍照天数），去掉已经是常驻地的
const options = computed(() => (state.value?.candidates ?? []).filter((c) => !state.value!.cities.includes(c.city)))

function daysLabel(city: string): string {
  const d = daysByCity.value.get(city)
  return d ? `${d} 天` : '图库里没有'
}

async function load() {
  try {
    const res = await fetch('/api/config/residence')
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
    state.value = data
    loadError.value = ''
  } catch (e: any) {
    loadError.value = e?.message || String(e)
  }
}

async function save(cities: string[] | null) {
  busy.value = true
  msg.value = ''
  msgError.value = false
  try {
    const res = await fetch('/api/config/residence', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cities }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
    state.value = data
    msg.value = data.mode === 'auto' ? '已恢复自动推断' : '已保存'
    return true
  } catch (e: any) {
    msgError.value = true
    msg.value = `保存失败：${e?.message || e}`
    return false
  } finally {
    busy.value = false
  }
}

// 自动模式下添加 = 在推断出的城市之外再加一个，转为手动设置
async function add() {
  const city = draft.value.trim()
  if (!city || !state.value || busy.value) return
  if (state.value.cities.includes(city)) {
    draft.value = ''
    return
  }
  if (await save([...state.value.cities, city])) draft.value = ''
}

onMounted(load)
</script>

<style scoped>
.res-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.res-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 4px 0 10px;
  border-radius: 6px;
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
}

.res-chip:not(:has(.res-remove)) {
  padding-right: 10px;
}

.res-days {
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-cap);
}

.res-remove {
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  line-height: 1;
  cursor: pointer;
}

.res-remove:hover {
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
}

.res-add {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}

.res-add .text-input {
  margin-top: 0;
  flex: 1;
}

.retry {
  color: inherit;
  text-decoration: underline;
}
</style>
