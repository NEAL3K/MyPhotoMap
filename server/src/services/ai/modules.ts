import type { AiModule, AiTask } from './contracts'

const modules = new Map<AiTask, AiModule<AiTask>>()

export function registerAiModule<T extends AiTask>(task: T, hooks: AiModule<T>) {
  if (modules.has(task)) throw new Error('重复注册识别模块')
  modules.set(task, hooks as AiModule<AiTask>)
  return () => modules.delete(task)
}
export const moduleOf = (task: AiTask) => modules.get(task)
/** 人物识别的结果只有人物模块会保存，没有注册时不能运行 */
export const canRun = (task: AiTask) => task !== 'facial-recognition' || !!modules.get(task)?.save
export const external = (task: AiTask, roots?: string[]) => modules.get(task)?.external?.(roots) ?? null
