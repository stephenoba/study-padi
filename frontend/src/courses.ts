import { type QueryClient, useQuery } from '@tanstack/react-query'

import { createCourse, getCourses } from './api'

const KEY = ['courses']

export const useCourses = () => useQuery({ queryKey: KEY, queryFn: getCourses })

export async function addCourse(client: QueryClient, data: { code: string; name: string }) {
  await createCourse(data)
  // Empty the list and load it again, so it's never shown without the new course.
  void client.resetQueries({ queryKey: KEY })
}
