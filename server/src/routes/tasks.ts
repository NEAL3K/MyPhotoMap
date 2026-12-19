import { Router } from 'express'
import { cancelTask, listTasks } from '../services/tasks'

export const tasksRouter = Router()

// 当前任务（排队、运行中）和最近完成的任务；进度通过 /ws/events 的 task 事件推送
tasksRouter.get('/', (_req, res) => {
  res.json({ tasks: listTasks() })
})

// 取消任务：排队中的立即取消，运行中的处理完手头这一个就停，已完成的部分保留
tasksRouter.post('/:id/cancel', (req, res) => {
  const r = cancelTask(req.params.id)
  if (r === 'not-found') return res.status(404).json({ error: '任务不存在' })
  if (r === 'finished') return res.status(409).json({ error: '任务已经结束' })
  res.json({ ok: true })
})
