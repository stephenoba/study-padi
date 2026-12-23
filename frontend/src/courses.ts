import { type QueryClient, useQuery } from '@tanstack/react-query'

import { createCourse, getCourses } from './api'
import { checkSameUser } from './session'

const KEY = ['courses']

/** With `follow`, asks again every two seconds while any files are still being read. */
export const useCourses = ({ follow = false } = {}) =>
  useQuery({
    queryKey: KEY,
    queryFn: async ({ client }) => {
      const courses = await getCourses()
      // The navbar already names someone, and the menu and dashboard must never be another's.
      await checkSameUser(client)
      return courses
    },
    refetchInterval: ({ state }) =>
      follow && state.data?.some((course) => course.files_processing > 0) ? 2000 : false,
  })

export async function addCourse(client: QueryClient, data: { code: string; name: string }) {
  await createCourse(data)
  // Empty the list and load it again, so it's never shown without the new course.
  void client.resetQueries({ queryKey: KEY })
}

/** Count files again, after adding or deleting one. */
export async function recountFiles(client: QueryClient) {
  // A count that started earlier would arrive with the old numbers.
  await client.cancelQueries({ queryKey: KEY })
  void client.invalidateQueries({ queryKey: KEY })
}
