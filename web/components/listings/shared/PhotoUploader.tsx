'use client'
// The shared photo uploader (owner claims here, listings in the next task). The browser uploads each
// file straight to Storage under `{user id}/{uuid}.{ext}` with the user's own session, reads its
// pixel size, and then a server action records the rows. Alt text saves when the field loses focus.
// Without JavaScript the grid still lists the photos; the controls need JavaScript and say so.
import Image from 'next/image'
import { useRef, useState, useSyncExternalStore } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { LIMITS, MAX_PHOTOS, PHOTO_BUCKET, PHOTO_MIME } from '@/lib/listings/config'
import { recordPhotos, removePhoto, updatePhotoAlt, type NewPhoto } from '@/lib/listings/actions/photos'
import type { ListingPhoto } from '@/lib/listings/types'
import { photoUrl } from '@/lib/listings/urls'
import { validatePhotoCount, validatePhotoMeta } from '@/lib/listings/validation'
import { createBrowserSupabase } from '@/lib/supabase/browser'

type Parent = { type: 'listing' | 'claim'; id: string }

const EXTENSION: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const subscribe = () => () => {}

async function readSize(file: File): Promise<{ width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(file)
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return size.width > 0 && size.height > 0 ? size : null
  } catch {
    return null
  }
}

export function PhotoUploader({
  parent,
  userId,
  initial,
}: {
  parent: Parent
  userId: string
  initial: ListingPhoto[]
}) {
  const [photos, setPhotos] = useState<ListingPhoto[]>(initial)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  // False on the server and during hydration: the upload controls only exist once JavaScript runs.
  const scripted = useSyncExternalStore(subscribe, () => true, () => false)

  async function upload(files: File[]) {
    setError('')
    setStatus('')
    if (files.length === 0) return
    const countProblem = validatePhotoCount(photos.length, files.length)
    if (countProblem) return setError(countProblem)
    for (const file of files) {
      const problem = validatePhotoMeta(file)
      if (problem) return setError(`${file.name}: ${problem}`)
    }

    setBusy(true)
    const supabase = createBrowserSupabase()
    const stored: NewPhoto[] = []
    const failures: string[] = []
    for (const [index, file] of files.entries()) {
      setStatus(`Uploading photo ${index + 1} of ${files.length}…`)
      const size = await readSize(file)
      if (!size) {
        failures.push(`${file.name} is not a readable image.`)
        continue
      }
      const path = `${userId}/${crypto.randomUUID()}.${EXTENSION[file.type]}`
      const { error: uploadError } = await supabase.storage
        .from(PHOTO_BUCKET)
        .upload(path, file, { contentType: file.type, upsert: false })
      if (uploadError) {
        failures.push(`We could not upload ${file.name}. Try again.`)
        continue
      }
      stored.push({ storage_path: path, width: size.width, height: size.height })
    }

    if (stored.length > 0) {
      setStatus('Saving photos…')
      const result = await recordPhotos({ parent, photos: stored })
      if (result.ok) {
        setPhotos((current) => [...current, ...result.photos])
        setStatus(`Added ${result.photos.length} photo${result.photos.length === 1 ? '' : 's'}.`)
      } else {
        setStatus('')
        failures.push(result.message)
      }
    } else {
      setStatus('')
    }
    if (failures.length > 0) setError(failures.join(' '))
    setBusy(false)
    if (input.current) input.current.value = ''
  }

  async function remove(photo: ListingPhoto) {
    setError('')
    setStatus('Removing photo…')
    const result = await removePhoto(photo.id)
    if (result.ok) {
      setPhotos((current) => current.filter((item) => item.id !== photo.id))
      setStatus('Photo removed.')
    } else {
      setStatus('')
      setError(result.message)
    }
  }

  async function saveAlt(photo: ListingPhoto, alt: string) {
    const text = alt.replace(/\s+/g, ' ').trim()
    if (text === photo.alt) return
    setError('')
    const result = await updatePhotoAlt(photo.id, text)
    if (result.ok && result.photo) {
      const saved = result.photo
      setPhotos((current) => current.map((item) => (item.id === saved.id ? { ...item, alt: saved.alt } : item)))
      setStatus('Description saved.')
    } else if (!result.ok) {
      setError(result.message)
    }
  }

  return (
    <section className="ls-uploader" aria-labelledby="photos-title">
      <h2 id="photos-title">Photos</h2>
      <p className="muted">
        JPEG, PNG or WebP, up to 8 MB each, {MAX_PHOTOS} photos at most. {photos.length} of {MAX_PHOTOS} added.
      </p>
      <noscript>
        <p className="muted">Photo upload needs JavaScript. Turn it on to add or remove photos.</p>
      </noscript>
      {scripted && (
        <div className="field">
          <label htmlFor={`photo-input-${parent.id}`}>Add photos</label>
          <input
            ref={input}
            id={`photo-input-${parent.id}`}
            type="file"
            multiple
            accept={PHOTO_MIME.join(',')}
            disabled={busy || photos.length >= MAX_PHOTOS}
            onChange={(event) => void upload(Array.from(event.currentTarget.files ?? []))}
          />
        </div>
      )}
      <p className="ls-upload-status" role="status">
        {status}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {photos.length === 0 ? (
        <p className="muted ls-photo-empty">
          <ImagePlus size={18} aria-hidden="true" /> No photos yet.
        </p>
      ) : (
        <ul className="ls-photos">
          {photos.map((photo, index) => (
            <li key={photo.id} className="ls-photo">
              <Image
                src={photoUrl(photo.storage_path)}
                alt={photo.alt || `Photo ${index + 1}, no description yet`}
                width={photo.width ?? 800}
                height={photo.height ?? 500}
                sizes="(max-width: 660px) 50vw, 220px"
              />
              {scripted && (
                <>
                  <div className="field">
                    <label htmlFor={`alt-${photo.id}`}>Describe this photo</label>
                    <input
                      id={`alt-${photo.id}`}
                      defaultValue={photo.alt}
                      maxLength={LIMITS.photoAlt}
                      autoComplete="off"
                      onBlur={(event) => void saveAlt(photo, event.currentTarget.value)}
                    />
                  </div>
                  <button className="btn danger" type="button" aria-label={`Remove photo ${index + 1}`} onClick={() => void remove(photo)}>
                    <Trash2 aria-hidden="true" /> Remove
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
