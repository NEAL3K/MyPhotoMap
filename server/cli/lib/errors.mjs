// 退出码约定：0 成功；1 用法或参数错误、服务端拒绝（4xx）；2 意料之外的错误（含服务端 5xx）；3 MyPhotoMap 没有运行
export const EXIT = { OK: 0, USAGE: 1, INTERNAL: 2, NOT_RUNNING: 3 }

export class CliError extends Error {
  constructor(message, { exitCode = EXIT.USAGE, extra = {} } = {}) {
    super(message)
    this.exitCode = exitCode
    this.extra = extra
  }
}

export const usageError = (message, extra) => new CliError(message, { exitCode: EXIT.USAGE, extra })
