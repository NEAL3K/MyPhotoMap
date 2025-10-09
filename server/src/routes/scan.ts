import { Router } from 'express'
import { scanOnce } from '../services/scan'

export const scanRouter = Router()

scanRouter.post('/', async (_req, res) => {
  const result = await scanOnce()
  res.json({ ok: true, result })
})

