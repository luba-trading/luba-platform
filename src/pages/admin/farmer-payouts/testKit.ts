import { fireEvent, screen } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'

/** Shared by the dialog tests in this folder. */
export const refusal = (message: string) => ({ data: null, error: { message } })
export const ok = { data: null, error: null }

export const field = (label: string | RegExp) => screen.getByLabelText(label)
export const fill = (label: string | RegExp, value: string) => fireEvent.change(field(label), { target: { value } })
export const button = (name: string) => screen.getByRole('button', { name })

export async function choose(user: UserEvent, select: string, option: string | RegExp) {
  await user.click(screen.getByRole('combobox', { name: select }))
  await user.click(screen.getByRole('option', { name: option }))
}
