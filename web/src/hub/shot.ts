// A picture for a mod's card, made small enough for the server in the browser. The share form and a
// mod's Settings both use it.

/** The server takes up to 512 KB of image; stay a little under. */
const SHOT_BYTES = 480 * 1024
const SHOT_MAX = 1600

const dataUrlBytes = (url: string) => Math.floor(((url.length - url.indexOf(',') - 1) * 3) / 4)

/** A picked image as a WebP (or JPEG) data: URL no wider or taller than 1600 px and under the size limit. */
export async function shrinkShot(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type)) throw new Error('Pick a PNG, JPEG or WebP image.')
  // Decoded straight from the file: the site's CSP doesn't allow blob: images, so an <img> can't load it.
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error('Could not read that image. Try another one.')
  })
  try {
    let scale = Math.min(1, SHOT_MAX / Math.max(img.width, img.height))
    for (let attempt = 0; attempt < 6; attempt++) {
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.width * scale))
      canvas.height = Math.max(1, Math.round(img.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('This browser could not read the image.')
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      for (const q of [0.88, 0.8, 0.7, 0.6]) {
        let out = canvas.toDataURL('image/webp', q)
        // Browsers without WebP encoding hand back PNG: use JPEG then.
        if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', q)
        if (dataUrlBytes(out) <= SHOT_BYTES) return out
      }
      scale *= 0.75
    }
    throw new Error('This image stays too big even made smaller. Try a smaller one.')
  } finally {
    img.close()
  }
}
