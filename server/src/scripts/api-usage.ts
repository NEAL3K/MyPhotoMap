import { prepareDB, closeDB, closeUsageDB } from '../db'
import { formatApiUsage } from '../services/apiUsage'

// 打印各 API 本周期的调用用量与剩余额度（只显示 key 指纹）
prepareDB()
console.log(formatApiUsage())
closeDB()
closeUsageDB()
