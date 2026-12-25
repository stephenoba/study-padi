import { type QueryClient, useQuery } from '@tanstack/react-query'

import { ApiError, createLesson, deleteLesson, getLesson, getLessons, type Lesson, type LessonSummary, retryLesson } from './api'
import { currentUserId } from './session'

/** The list, and with a lesson's id after it, that lesson. */
export const lessonsKey = (courseId: number) => ['course', courseId, 'lessons']

/** Asks again every two seconds while any are being written. */
export const useLessons = (courseId: number) =>
  useQuery({
    queryKey: lessonsKey(courseId),
    queryFn: () => getLessons(courseId),
    refetchInterval: ({ state }) =>
      state.data?.some((lesson) => lesson.status === 'writing') ? 2000 : false,
  })

/** Its parts arrive one by one, so this asks again until all are there. */
export const useLesson = (courseId: number, lessonId: number) =>
  useQuery({
    queryKey: [...lessonsKey(courseId), lessonId],
    queryFn: () => getLesson(courseId, lessonId),
    // Not for one that was deleted meanwhile, whose last answer still says it's being written.
    refetchInterval: ({ state }) =>
      state.data?.status === 'writing' && !(state.error instanceof ApiError && state.error.status === 404)
        ? 2000
        : false,
  })

export async function startLesson(client: QueryClient, courseId: number, topic: string, model: string) {
  const lesson = await createLesson(currentUserId(client), courseId, topic, model)
  void client.invalidateQueries({ queryKey: lessonsKey(courseId) })
  return lesson
}

export async function goOn(client: QueryClient, courseId: number, lesson: Lesson, model: string) {
  await retryLesson(currentUserId(client), courseId, lesson.id, model)
  await client.invalidateQueries({ queryKey: lessonsKey(courseId) })
}

export async function removeLesson(client: QueryClient, courseId: number, lessonId: number) {
  await deleteLesson(currentUserId(client), courseId, lessonId)
  // Only the list: the lesson itself is still on screen, and is gone.
  const list = { queryKey: lessonsKey(courseId), exact: true }
  await client.cancelQueries(list)
  client.setQueryData<LessonSummary[]>(list.queryKey, (old) => old?.filter(({ id }) => id !== lessonId))
  void client.invalidateQueries(list)
}

/** Load lessons again after a file was deleted. What they quoted from it must not come back. */
export async function forgetQuotes(client: QueryClient, courseId: number) {
  const list = lessonsKey(courseId)
  await client.cancelQueries({ queryKey: list })
  const isLesson = ({ queryKey }: { queryKey: readonly unknown[] }) => queryKey.length > list.length
  void client.resetQueries({ queryKey: list, predicate: isLesson })
}
