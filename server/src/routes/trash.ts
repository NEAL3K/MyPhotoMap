import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { route } from '../utils/apiError'
import { addToTrash, chooseFiles, putBack, setDefaultFiles, startDelete, trashState } from '../services/trash'

/** 软件里的垃圾桶（services/trash.ts）。修改类接口都要带令牌，返回改后的整份状态 */
export const trashRouter = Router()

trashRouter.get('/', route((_req, res) => res.json(trashState())))
// 放进垃圾桶 { ids, files? }；放回 { ids }，返回里的 undo 可原样交给放进垃圾桶来撤销
trashRouter.post('/', requireToken, route((req, res) => res.json(addToTrash(req.body ?? {}))))
trashRouter.post('/restore', requireToken, route((req, res) => res.json(putBack(req.body ?? {}))))
// 同名 JPG 和 RAW 删除哪个 { ids, files }；默认值 { files }
trashRouter.put('/files', requireToken, route((req, res) => res.json(chooseFiles(req.body ?? {}))))
trashRouter.put('/default-files', requireToken, route((req, res) => res.json(setDefaultFiles(req.body ?? {}))))
// 全部放进 Windows 回收站 { rev }：rev 是界面确认时看到的那份清单的编号，对不上就不删。后台任务，立即返回
trashRouter.post('/delete', requireToken, route((req, res) => res.status(202).json(startDelete(req.body ?? {}))))
