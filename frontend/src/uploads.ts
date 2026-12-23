import {
  useIsMutating,
  useMutation,
  useMutationState,
  useQueryClient,
} from '@tanstack/react-query'
import { useEffect } from 'react'

import { ApiError } from './api'
import { addNote } from './notes'
import { useSession } from './session'

const KEY = 'upload'

interface Upload {
  file: File
  /** Shared by files chosen together. `stop` is why the rest won't be sent. */
  batch: { stop?: ApiError }
}

/**
 * Uploads to one course, sent one at a time. They live in the mutation cache, so they carry on,
 * and their failures are kept, while the student looks at other pages.
 */
export function useUploads(courseId: number) {
  const client = useQueryClient()
  const userId = useSession().data?.id
  const mutationKey = [KEY, userId, courseId]
  const { mutate } = useMutation({
    mutationKey,
    scope: { id: KEY },
    gcTime: Infinity,
    mutationFn: async ({ file, batch }: Upload) => {
      if (batch.stop) throw batch.stop
      try {
        await addNote(client, courseId, file)
      } catch (error) {
        // These would refuse every other file too.
        if (error instanceof ApiError && [401, 429].includes(error.status)) batch.stop = error
        throw error
      }
    },
  })
  const uploads = useMutationState({
    filters: { mutationKey },
    select: ({ state }) => ({
      name: (state.variables as Upload).file.name,
      status: state.status,
      isPaused: state.isPaused,
      error: state.error,
    }),
  })

  function upload(files: File[]) {
    const cache = client.getMutationCache()
    // Problems of files sent just now may not have been seen yet, except for a second try.
    const busy = cache.find({ mutationKey, status: 'pending' })
    const names = files.map(({ name }) => name)
    for (const old of cache.findAll({ mutationKey, status: 'error' })) {
      if (!busy || names.includes((old.state.variables as Upload).file.name)) cache.remove(old)
    }
    send(files)
  }

  function send(files: File[]) {
    const batch = {}
    for (const file of files) mutate({ file, batch })
  }

  return { upload, progress: progress(uploads), problems: problems(uploads) }
}

function progress(uploads: { name: string; status: string; isPaused: boolean }[]): string {
  const pending = uploads.filter(({ status }) => status === 'pending')
  if (!pending[0]) return ''
  const more = pending.length > 1 ? ` (${pending.length - 1} more to go)` : ''
  // Paused means offline, or behind files for another course.
  const active = pending.find(({ isPaused }) => !isPaused)
  return `${active ? 'Uploading' : 'Waiting to upload'} ${(active ?? pending[0]).name}${more}…`
}

/** One line for each reason, naming the files it applies to. */
function problems(uploads: { name: string; error: Error | null }[]): string[] {
  const reasons = new Map<string, string[]>()
  for (const { name, error } of uploads) {
    if (!error) continue
    const signedOut = error instanceof ApiError && error.status === 401
    const reason = signedOut ? 'You were signed out before this was uploaded.' : error.message
    reasons.set(reason, [...(reasons.get(reason) ?? []), name])
  }
  return [...reasons].map(([reason, names]) => `${names.join(', ')}: ${reason}`)
}

/** Ask before the tab closes while files are still being sent. */
export function useUploadWarning() {
  const busy = useIsMutating({ mutationKey: [KEY] }) > 0
  useEffect(() => {
    if (!busy) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])
}
