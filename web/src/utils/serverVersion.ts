/** 正在运行的后端版本号；后端没连上、或旧版后端不返回版本号时为 null（界面上就不显示） */
export async function fetchServerVersion(): Promise<string | null> {
  try {
    const res = await fetch('/api/version', { cache: 'no-store' })
    if (!res.ok) return null
    const data = (await res.json()) as { version?: unknown } | null
    return typeof data?.version === 'string' && data.version.trim() ? data.version.trim() : null
  } catch {
    return null
  }
}
