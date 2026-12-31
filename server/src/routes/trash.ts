import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { route } from '../utils/apiError'
import { addToTrash, putBack, setDefaultFiles, setTrashFiles, startDelete, trashState } from '../services/trash'

/** 软件里的垃圾桶（services/trash.ts）。修改类接口都要带令牌，返回改后的整份状态 */
export const trashRouter = Router()

trashRouter.get('/', route((_req, res) => res.json(trashState())))
// 放进垃圾桶 { ids, files?, addedAt? }：files 是要删的文件 both / jpg / raw；放回 { ids }，返回里的 undo 可原样交给放进垃圾桶来撤销
trashRouter.post('/', requireToken, route(async (req, res) => res.json(await addToTrash(req.body ?? {}))))
trashRouter.post('/restore', requireToken, route((req, res) => res.json(putBack(req.body ?? {}))))
// 改已经在垃圾桶里的照片要删的文件 { ids, files }
trashRouter.put('/files', requireToken, route((req, res) => res.json(setTrashFiles(req.body ?? {}))))
// 放进垃圾桶时用的选项 { files }
trashRouter.put('/default-files', requireToken, route((req, res) => res.json(setDefaultFiles(req.body ?? {}))))
// 按清单放进 Windows 回收站 { rev, ids, counts }：rev 是界面确认时看到的那份清单的编号，counts 是确认框里写的各类文件个数，对不上就不删。
// 删哪些文件由每张照片记下的决定。后台任务，立即返回
trashRouter.post('/delete', requireToken, route((req, res) => res.status(202).json(startDelete(req.body ?? {}))))
