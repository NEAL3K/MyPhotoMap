import { setImmediate as nextTurn } from 'node:timers/promises'
import { getDB, getSetting, setSetting } from '../db'
import { editBatches, getEditedFolders, type DetectionRow } from './editDetection'
import { detectSequences, type SequenceRow } from './sequenceGroups'

const pending = 'scanMatchingPending'

export const matchingPending = () => !!getSetting(pending)

export function markMatchingPending() {
  setSetting(pending, '1')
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

async function calculate() {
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
    await nextTurn()
  }

  const work = editBatches(rows, getEditedFolders())
  let step = work.next()
  while (!step.done) {
    await nextTurn()
    step = work.next()
  }
  const edits = step.value
  const candidates: Row[] = []
  const changed = new Set<Row>()
  for (let i = 0; i < rows.length; i++) {
    if (i % 1024 === 0) await nextTurn()
    const row = rows[i]
    const edit = edits.get(row.id)!
    const reasons = edit.isEdited ? JSON.stringify(edit.editReasons) : null
    if (row.isEdited !== edit.isEdited || row.editReasons !== reasons || row.originalPhotoId !== edit.originalPhotoId) {
      changed.add(row)
      row.isEdited = edit.isEdited
      row.editReasons = reasons
      row.originalPhotoId = edit.originalPhotoId
    }
    if (row.burstUuid || (row.bodySerial && (row.bracketShot != null || row.shutterCount != null))) candidates.push(row)
  }

  await nextTurn()
  const { assignments } = detectSequences(candidates)
  for (let i = 0; i < rows.length; i++) {
    if (i % 1024 === 0) await nextTurn()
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

export async function settleMatching() {
  if (!matchingPending()) return false
  const db = getDB()
  // 同一连接的写入看 total_changes，其他连接的提交看 data_version。
  const version = db.prepare("SELECT total_changes() || ':' || data_version FROM pragma_data_version").pluck()
  const update = db.prepare(`UPDATE photos SET isEdited=@isEdited, editReasons=@editReasons,
    originalPhotoId=@originalPhotoId, seqGroupId=@seqGroupId, seqKind=@seqKind, seqIndex=@seqIndex WHERE id=@id`)
  const clear = db.prepare('DELETE FROM settings WHERE key=?')
  for (let attempt = 0; attempt < 3; attempt++) {
    let before = version.get()
    const changes = await calculate()
    if (before !== version.get()) continue
    if (!changes.length) {
      clear.run(pending)
      return false
    }
    // 首次建库可能有数万行。末批提交前保留标记，中断后仍会重算。
    const batchSize = changes.length <= 512 ? changes.length : 128
    const write = db.transaction((offset: number) => {
      const end = Math.min(offset + batchSize, changes.length)
      for (let i = offset; i < end; i++) update.run(changes[i])
      if (end === changes.length) clear.run(pending)
      return end
    })
    let offset = 0
    while (before === version.get()) {
      offset = write(offset)
      if (offset === changes.length) return true
      before = version.get()
      await nextTurn()
    }
  }
  return false
}
