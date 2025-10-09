import { scanOnce } from '../src/services/scan'
import { prepareDB } from '../src/db'

async function main() {
  prepareDB()
  const result = await scanOnce()
  console.log('Scan result:', result)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})

