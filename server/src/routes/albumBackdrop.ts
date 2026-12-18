import { Router } from 'express'
import { requireToken } from '../middleware/auth'
import { route } from '../utils/apiError'
import { getBackdropTuning, saveBackdropTuning } from '../services/albumBackdropTuning'

export const albumBackdropRouter = Router()

// 只读接口不需要令牌；保存挂 requireToken。还没保存过时返回 null，界面用出厂默认值
albumBackdropRouter.get('/', route((_req, res) => res.json(getBackdropTuning())))

// 请求体 { mode: 'dark' | 'light', tuning }：只更新该模式，返回保存后的全部
albumBackdropRouter.put('/', requireToken, route((req, res) => res.json(saveBackdropTuning(req.body?.mode, req.body?.tuning))))
