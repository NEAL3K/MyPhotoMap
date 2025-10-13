import { Router } from 'express'
import { scanOnce } from '../services/scan'

export const scanRouter = Router()

scanRouter.post('/', async (req, res) => {
  const { folderPath } = req.body || {}
  const result = await scanOnce(folderPath)
  res.json({ ok: true, result })
})

