import { type QueryClient, useQuery } from '@tanstack/react-query'

import { deleteNote, getCourse, getNotes, searchNotes, uploadNote } from './api'
import { recountFiles } from './courses'
import { forgetQuotes } from './lessons'
import { currentUserId } from './session'

const notesKey = (courseId: number) => ['course', courseId, 'notes']
const searchKey = (courseId: number) => ['course', courseId, 'search']

export const countFiles = (count: number) => (count === 1 ? '1 file' : `${count} files`)

export const useCourse = (id: string) =>
  useQuery({ queryKey: ['course', Number(id)], queryFn: () => getCourse(id) })

/** The course's files. Asks again every two seconds while any are still being read. */
export const useNotes = (courseId: number) =>
  useQuery({
    queryKey: notesKey(courseId),
    queryFn: () => getNotes(courseId),
    refetchInterval: ({ state }) =>
      state.data?.some((note) => note.status === 'processing') ? 2000 : false,
  })

export const useSearch = (courseId: number, question: string) =>
  useQuery({
    queryKey: [...searchKey(courseId), question],
    queryFn: () => searchNotes(courseId, question),
    enabled: question !== '',
  })

export async function addNote(client: QueryClient, courseId: number, file: File) {
  await uploadNote(currentUserId(client), courseId, file)
  // A list requested before the upload would arrive without it.
  await client.cancelQueries({ queryKey: notesKey(courseId) })
  void client.invalidateQueries({ queryKey: notesKey(courseId) })
  await recountFiles(client)
}

export async function removeNote(client: QueryClient, courseId: number, noteId: number) {
  await deleteNote(currentUserId(client), courseId, noteId)
  // Passages from a deleted file must not stay on screen.
  void client.resetQueries({ queryKey: searchKey(courseId) })
  void forgetQuotes(client, courseId)
  void recountFiles(client)
  await client.invalidateQueries({ queryKey: notesKey(courseId) })
}
