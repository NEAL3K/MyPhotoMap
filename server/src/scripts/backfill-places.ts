import { iso1A2Code } from '@rapideditor/country-coder'
import { prepareDB, closeDB, getDB } from '../db'
import { assignPlaceGroups, geocodePendingGroups, recomputeAutoNames, resolvePhotos } from '../services/places'
import { formatApiUsage } from '../services/apiUsage'

/**
 * 地点命名回填
 * 默认：分组 → 请求待请求的组（尚未编码，或上次请求出错的）→ 写回所有照片的地名
 * --force：所有组重新请求（手动命名不会被覆盖）
 * --overseas：只对非国内的组强制重新请求（旧 osm 组改写为 google）；国内组不动
 * --recompute：只用已存候选按当前规则重算 autoName，不发请求
 * 结束时打印本周期 API 用量；额度用完会停止
 */

// 海外组：countryCode 不是 CN；countryCode 缺失（旧数据）时按坐标判定
function overseasGroupIds(): number[] {
  const rows = getDB().prepare('SELECT id, lat, lng, countryCode, provider FROM place_groups').all() as {
    id: number
    lat: number
    lng: number
    countryCode: string | null
    provider: string | null
  }[]
  return rows
    .filter((g) => {
      if (g.countryCode) return g.countryCode !== 'CN'
      if (g.provider === 'amap') return false
      return (iso1A2Code([g.lng, g.lat]) ?? null) !== 'CN'
    })
    .map((g) => g.id)
}

async function main() {
  prepareDB()
  const args = new Set(process.argv.slice(2))

  if (args.has('--recompute')) {
    const r = recomputeAutoNames()
    console.log(`重算完成：${r.total} 个组，${r.changed} 个自动地名有变化`)
    return
  }

  const g = assignPlaceGroups()
  console.log(`分组完成：新建 ${g.created}，入组 ${g.assigned}，删除空组 ${g.removed}`)

  const total = (getDB().prepare('SELECT COUNT(*) AS n FROM place_groups').get() as { n: number }).n
  const ids = args.has('--overseas') ? overseasGroupIds() : undefined
  console.log(
    `共 ${total} 个地点组` +
      (ids ? `，重新请求其中 ${ids.length} 个海外组` : args.has('--force') ? '，全部重新请求' : '，请求尚未编码或上次出错的'),
  )

  const r = await geocodePendingGroups({
    force: args.has('--force'),
    ids,
    onProgress: (p) => {
      const pos = `${p.group.lat.toFixed(5)},${p.group.lng.toFixed(5)}`
      console.log(
        p.ok
          ? `[${p.index}/${p.total}] ${pos} ${p.provider} → ${p.autoName ?? '(无)'}`
          : `[${p.index}/${p.total}] ${pos} 失败：${p.error}`,
      )
    },
  })
  resolvePhotos()
  console.log(`完成：成功 ${r.done}，失败 ${r.failed}`)
  if (r.quotaExceeded) console.log('API 额度已用完，已停止；下个周期再运行即可继续（未完成的组，即尚未编码或上次请求出错的，会被重试）')
}

// 请求超时用的 AbortSignal.timeout 不阻止进程退出；连接卡住时事件循环会变空，
// 进程会在回填中途无声退出。运行期间挂一个保活计时器
const keepAlive = setInterval(() => {}, 60_000)

main()
  .then(() => console.log('\n本周期 API 用量：\n' + formatApiUsage()))
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => {
    clearInterval(keepAlive)
    closeDB()
  })
