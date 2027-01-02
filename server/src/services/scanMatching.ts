import { randomUUID } from 'node:crypto'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { getDB, getSetting, setSetting } from '../db'
import { editBatches, editSummary, getEditedFolders, type DetectionRow, type EditSummary } from './editDetection'
import { detectSequences, type SequenceRow } from './sequenceGroups'

const pending = 'scanMatchingPending'

export const matchingToken = () => getSetting(pending)
export const matchingPending = () => !!matchingToken()

export function markMatchingPending() {
  const token = randomUUID()
  setSetting(pending, token)
  return token
}

type Row = DetectionRow & SequenceRow & {
  pos: number
  camera: string | null
  editReasons: string | null
  originalPhotoId: string | null
  seqGroupId: string | null
  seqKind: string | null
  seqIndex: number | null
}

// 沿用原先的表顺序。机型尺寸票数相同时，最先出现的尺寸胜出。
const sql = `SELECT rowid AS pos, id, title, dateTaken, tzOffset, storageKey, scanRoot,
  CASE WHEN json_valid(exif) THEN json_extract(exif,'$.Make','$.Model','$.ImageWidth','$.ImageHeight') END AS camera,
  software, creatorTool, modifyDate, subSecTimeOriginal, crsProcessVersion, crsHasSettings,
  xmpHistory, derivedFrom, documentId, originalDocumentId, preservedFileName, fileSize,
  releaseMode, releaseMode2, seqNumber, shutterCount, bodySerial, burstUuid, bracketMode,
  bracketShot, focusPosition, isEdited, editReasons, originalPhotoId, seqGroupId, seqKind, seqIndex
  FROM photos WHERE rowid > ? ORDER BY rowid LIMIT 512`

function* calculate(onSummary?: (summary: EditSummary) => void) {
  const read = getDB().prepare(sql)
  const rows: Row[] = []
  let pos = -Infinity
  for (;;) {
    const batch = read.all(pos) as Row[]
    if (!batch.length) break
    for (const row of batch) {
      if (row.camera) {
        const [Make, Model, ImageWidth, ImageHeight] = JSON.parse(row.camera)
        row.cameraInfo = { Make, Model, ImageWidth, ImageHeight }
      }
      rows.push(row)
      pos = row.pos
    }
    yield
  }

  const edits = yield* editBatches(rows, getEditedFolders())
  onSummary?.(editSummary(edits))
  const changed = new Set<Row>()
  for (let i = 0; i < rows.length; i++) {
    if (i % 1024 === 0) yield
    const row = rows[i]
    const edit = edits.get(row.id)!
    const reasons = edit.isEdited ? JSON.stringify(edit.editReasons) : null
    if (row.isEdited !== edit.isEdited || row.editReasons !== reasons || row.originalPhotoId !== edit.originalPhotoId) {
      changed.add(row)
      row.isEdited = edit.isEdited
      row.editReasons = reasons
      row.originalPhotoId = edit.originalPhotoId
    }
  }

  yield
  const { assignments } = detectSequences(rows)
  for (let i = 0; i < rows.length; i++) {
    if (i % 1024 === 0) yield
    const row = rows[i]
    const a = assignments.get(row.id)
    if (row.seqGroupId === (a?.groupId ?? null) && row.seqKind === (a?.kind ?? null) && row.seqIndex === (a?.index ?? null)) continue
    changed.add(row)
    row.seqGroupId = a?.groupId ?? null
    row.seqKind = a?.kind ?? null
    row.seqIndex = a?.index ?? null
  }
  return [...changed]
}

export async function settleMatching(initial = matchingToken(), onSummary?: (summary: EditSummary) => void) {
  if (!initial) return false
  const db = getDB()
  // 同一连接只跟踪匹配输入，其他连接提交的变化由 SQLite 标识。
  const version = db.prepare('SELECT data_version FROM pragma_data_version').pluck()
  const update = db.prepare(`UPDATE photos SET isEdited=@isEdited, editReasons=@editReasons,
    originalPhotoId=@originalPhotoId, seqGroupId=@seqGroupId, seqKind=@seqKind, seqIndex=@seqIndex WHERE id=@id`)
  const clear = db.prepare('DELETE FROM settings WHERE key=? AND value=?')
  let changed = false
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = version.get()
    const token = getSetting(pending)
    const work = calculate(onSummary)
    let step = work.next()
    while (!step.done) {
      await nextTurn()
      if (token !== getSetting(pending)) break
      step = work.next()
    }
    if (!step.done) continue
    const changes = step.value
    const batchSize = changes.length <= 512 ? changes.length : 128
    const write = db.transaction((offset: number) => {
      if (before !== version.get() || token !== getSetting(pending)) return null
      const end = Math.min(offset + batchSize, changes.length)
      for (let i = offset; i < end; i++) update.run(changes[i])
      if (end === changes.length) clear.run(pending, initial)
      return end
    })
    let offset = 0
    for (;;) {
      const end = write.immediate(offset)
      if (end === null) break
      changed ||= end > offset
      if (end === changes.length) return changed
      offset = end
      await nextTurn()
    }
  }

  // 连续两次被打断时锁定写入，一次算完。只清本轮开始时的待办。
  return db.transaction(() => {
    const work = calculate(onSummary)
    let step = work.next()
    while (!step.done) step = work.next()
    for (const row of step.value) update.run(row)
    clear.run(pending, initial)
    return changed || step.value.length > 0
  }).immediate()
}
