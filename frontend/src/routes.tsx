import type { RouteObject } from 'react-router'

import { AppShell } from './AppShell'
import { RequireUser, RequireVisitor } from './guards'
import { Course } from './pages/Course'
import { Dashboard } from './pages/Dashboard'
import { ForgotPassword } from './pages/ForgotPassword'
import { Lesson } from './pages/Lesson'
import { NewCourse } from './pages/NewCourse'
import { Crashed, NotFound } from './pages/Problem'
import { ResetPassword } from './pages/ResetPassword'
import { Settings } from './pages/Settings'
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
          {
            element: <AppShell />,
            children: [
              { path: '/', element: <Dashboard /> },
              { path: '/courses/new', element: <NewCourse /> },
              { path: '/courses/:id', element: <Course /> },
              { path: '/courses/:id/lessons/:lessonId', element: <Lesson /> },
              { path: '/settings', element: <Settings /> },
            ],
          },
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
