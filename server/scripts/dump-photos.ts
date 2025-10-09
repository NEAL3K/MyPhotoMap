import { getDB, prepareDB } from '../src/db'

prepareDB()
const db = getDB()
const rows = db.prepare('SELECT id, title, dateTaken, originalUrl, latitude, longitude FROM photos ORDER BY dateTaken DESC').all()
console.log(rows)

