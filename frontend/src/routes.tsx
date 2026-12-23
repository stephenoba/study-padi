import type { RouteObject } from 'react-router'

import { RequireUser, RequireVisitor } from './guards'
import { Course } from './pages/Course'
import { Courses } from './pages/Courses'
import { ForgotPassword } from './pages/ForgotPassword'
import { NewCourse } from './pages/NewCourse'
import { Crashed, NotFound } from './pages/Problem'
import { ResetPassword } from './pages/ResetPassword'
import { SignIn } from './pages/SignIn'
import { SignUp } from './pages/SignUp'

export const routes: RouteObject[] = [
  {
    errorElement: <Crashed />,
    children: [
      // Pages are private unless they are listed outside RequireUser.
      {
        element: <RequireUser />,
        children: [
          { path: '/', element: <Courses /> },
          { path: '/courses/new', element: <NewCourse /> },
          { path: '/courses/:id', element: <Course /> },
        ],
      },
      {
        element: <RequireVisitor />,
        children: [
          { path: '/login', element: <SignIn /> },
          { path: '/signup', element: <SignUp /> },
        ],
      },
      { path: '/forgot-password', element: <ForgotPassword /> },
      { path: '/reset-password', element: <ResetPassword /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]
