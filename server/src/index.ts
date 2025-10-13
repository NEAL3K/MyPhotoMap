import express from 'express'
import path from 'node:path'
import { APP, PATHS } from './config'
import { prepareDB } from './db'
import { photosRouter } from './routes/photos'
import { imagesRouter } from './routes/images'
import { scanRouter } from './routes/scan'
import { localImagesRouter } from './routes/local-images'

prepareDB()

const app = express()
app.use(express.json({ limit: '5mb' }))

// API routes
app.use('/api/photos', photosRouter)
app.use('/api/scan', scanRouter)

// Image routes
app.use('/', imagesRouter)
app.use('/local-image', localImagesRouter)

// Health & info
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', photosPath: PATHS.PHOTOS_BASE_PATH, thumbsPath: PATHS.THUMBS_BASE_PATH })
})

app.listen(APP.PORT, () => {
  console.log(`MyPhotoMap server listening on http://localhost:${APP.PORT}`)
})

