import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'

import { addCourse } from '../courses'
import { type Field, Form } from '../Form'
import { PageHeading } from '../PageHeading'

const FIELDS: Field[] = [
  { name: 'code', label: 'Course code', type: 'text', hint: 'For example, CSC 201' },
  { name: 'name', label: 'Course name', type: 'text', hint: 'For example, Data Structures' },
]

export function NewCourse() {
  const client = useQueryClient()
  const navigate = useNavigate()

  return (
    <>
      <PageHeading>Add a course</PageHeading>
      <div className="narrow">
        <Form
          fields={FIELDS}
          submitLabel="Add course"
          onSubmit={({ code = '', name = '' }) => addCourse(client, { code, name })}
          onDone={() => void navigate('/')}
        />
        <Link to="/">Cancel</Link>
      </div>
    </>
  )
}
