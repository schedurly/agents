import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, extname, isAbsolute } from 'node:path'
import { SchedurlyError } from './client.js'
import { ToolInputError } from './validate.js'

export const MEDIA_TYPES = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_VIDEO_BYTES = 500 * 1024 * 1024

/** Base64 SHA-256 of a file, streamed so large videos are not held in memory. */
export async function fileChecksum(path, signal) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk)
  return hash.digest('base64')
}

/**
 * Upload one local file to the user's Schedurly media library:
 * prepare an upload, PUT the bytes to the signed URL, then complete it.
 * @returns the API's `{ media }` response, including the media ID for posts.
 */
export async function uploadMedia(client, args, { signal, fetch: fetchImpl = client.fetch } = {}) {
  const { path } = args
  if (typeof path !== 'string' || !isAbsolute(path)) throw new ToolInputError('path must be an absolute path to a local file')
  const fileType = MEDIA_TYPES[extname(path).toLowerCase()]
  if (!fileType) throw new ToolInputError('Supported formats are MP4, MOV, JPEG, PNG and WebP')
  let info
  try {
    info = await stat(path)
  } catch {
    throw new ToolInputError(`File not found: ${path}`)
  }
  if (!info.isFile()) throw new ToolInputError(`Not a file: ${path}`)
  const isVideo = fileType.startsWith('video/')
  const max = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES
  if (info.size === 0) throw new ToolInputError('The file is empty')
  if (info.size > max) throw new ToolInputError(`${isVideo ? 'Videos' : 'Images'} can be up to ${max / 1024 / 1024} MB`)
  if (isVideo && !(typeof args.durationSeconds === 'number' && args.durationSeconds > 0)) {
    throw new ToolInputError('durationSeconds is required for videos')
  }

  const body = {
    fileName: basename(path).slice(0, 200),
    fileType,
    fileSize: info.size,
    checksum: await fileChecksum(path, signal),
  }
  if (isVideo) body.duration = args.durationSeconds
  if (Number.isInteger(args.width) && args.width > 0) body.width = args.width
  if (Number.isInteger(args.height) && args.height > 0) body.height = args.height

  const prepared = await client.prepareUpload(body, { signal })
  if (typeof prepared?.uploadUrl !== 'string' || !prepared.uploadUrl.startsWith('https://') || !prepared.uploadId) {
    throw new SchedurlyError('Schedurly did not return a valid upload URL.', { code: 'bad_response' })
  }
  const headers = { ...(prepared.headers || {}), 'Content-Length': String(info.size) }
  let put
  try {
    put = await fetchImpl(prepared.uploadUrl, {
      method: prepared.method || 'PUT',
      headers,
      body: createReadStream(path, { signal }),
      duplex: 'half',
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw signal.reason ?? error
    throw new SchedurlyError(`Uploading the file failed: ${error?.message || String(error)}`, { code: 'upload_failed' })
  }
  if (!put.ok) {
    await put.body?.cancel().catch(() => {})
    throw new SchedurlyError(`Uploading the file failed with HTTP ${put.status}. Try again; the upload URL is valid for 15 minutes.`, {
      status: put.status,
      code: 'upload_failed',
    })
  }
  await put.body?.cancel().catch(() => {})
  return client.completeUpload(prepared.uploadId, { signal })
}
