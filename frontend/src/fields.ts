import type { Field } from './AuthForm'

export const emailField: Field = {
  name: 'email',
  label: 'Email',
  type: 'email',
  autoComplete: 'username',
}

export const newPasswordField: Field = {
  name: 'password',
  label: 'Password',
  type: 'password',
  autoComplete: 'new-password',
  hint: 'At least 8 characters. Avoid common passwords and ones like your email.',
}
