import { defineStore } from 'pinia'

export interface Photo {
  id: string
  title?: string
  width?: number
  height?: number
  aspectRatio?: number
  dateTaken?: string
  originalUrl?: string
  thumbnailUrl?: string
  latitude?: number | null
  longitude?: number | null
}

export const usePhotosStore = defineStore('photos', {
  state: () => ({
    items: [] as Photo[],
    loading: false,
    error: '' as string | null,
  }),
  actions: {
    async fetchAll() {
      this.loading = true
      this.error = null
      try {
        const res = await fetch('/api/photos')
        if (!res.ok) throw new Error(await res.text())
        const data = await res.json()
        this.items = data
      } catch (e: any) {
        this.error = e?.message || String(e)
      } finally {
        this.loading = false
      }
    },
  },
})

