const DATABASE_NAME = 'tropas-device-settings'
const STORE_NAME = 'preferences'
const MAX_SOURCE_BYTES = 20 * 1024 * 1024
const MAX_STORED_BYTES = 3 * 1024 * 1024
const WALLPAPER_WIDTH = 1920
const WALLPAPER_HEIGHT = 1080

function openDatabase(): Promise<IDBDatabase> {
  if (!('indexedDB' in window)) {
    return Promise.reject(new Error('This browser does not support local background settings.'))
  }

  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not open local background settings.'))
  })
}

export async function loadWallpaper(userId: string): Promise<Blob | null> {
  const database = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly')
    const request = transaction.objectStore(STORE_NAME).get(userId)
    let wallpaper: Blob | null = null

    request.onsuccess = () => {
      if (request.result instanceof Blob) wallpaper = request.result
    }
    request.onerror = () => reject(request.error ?? new Error('Could not read the saved background.'))
    transaction.oncomplete = () => {
      database.close()
      resolve(wallpaper)
    }
    transaction.onerror = () => {
      database.close()
      reject(transaction.error ?? new Error('Could not read the saved background.'))
    }
    transaction.onabort = () => {
      database.close()
      reject(transaction.error ?? new Error('Reading the saved background was interrupted.'))
    }
  })
}

export async function saveWallpaper(userId: string, wallpaper: Blob | null): Promise<void> {
  const database = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite')
    const store = transaction.objectStore(STORE_NAME)
    if (wallpaper) store.put(wallpaper, userId)
    else store.delete(userId)

    transaction.oncomplete = () => {
      database.close()
      resolve()
    }
    transaction.onerror = () => {
      database.close()
      reject(transaction.error ?? new Error('Could not save the background on this device.'))
    }
    transaction.onabort = () => {
      database.close()
      reject(transaction.error ?? new Error('Saving the background was interrupted.'))
    }
  })
}

export async function prepareWallpaper(file: File): Promise<Blob> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPG, PNG, or WebP image.')
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error('Choose an image smaller than 20 MB.')
  }

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('This image could not be opened. Try a JPG, PNG, or WebP file.')
  }

  try {
    const scale = Math.min(1, WALLPAPER_WIDTH / bitmap.width, WALLPAPER_HEIGHT / bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('This browser could not prepare the background image.')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

    const compressed = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/webp', 0.82)
    })
    if (!compressed) throw new Error('This browser could not compress the background image.')
    if (compressed.size > MAX_STORED_BYTES) {
      throw new Error('The prepared background is still over 3 MB. Choose a smaller image.')
    }
    return compressed
  } finally {
    bitmap.close()
  }
}
