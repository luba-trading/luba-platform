import { useState, type FormEvent } from 'react'
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField } from '@mui/material'

export interface PromptField {
  name: string
  label: string
  required?: boolean
  initial?: string
  type?: 'text' | 'number' | 'date'
  options?: { value: string; label: string }[]
}
interface Request {
  title: string
  confirm: string
  fields: PromptField[]
  resolve: (values: Record<string, string> | null) => void
}

/** A dialog replacement for window.prompt. `ask` resolves to null if the person backs out. */
export function usePrompt() {
  const [request, setRequest] = useState<Request | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})

  const ask = (title: string, confirm: string, fields: PromptField[]) =>
    new Promise<Record<string, string> | null>((resolve) => {
      setValues(Object.fromEntries(fields.map((f) => [f.name, f.initial ?? ''])))
      setRequest({ title, confirm, fields, resolve })
    })
  const close = (result: Record<string, string> | null) => {
    request?.resolve(result)
    setRequest(null)
  }
  const missing = request?.fields.some((f) => f.required && !values[f.name]?.trim())
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!missing) close(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()])))
  }

  const promptDialog = request && (
    <Dialog open onClose={() => close(null)} fullWidth maxWidth="sm">
      <form onSubmit={submit}>
        <DialogTitle>{request.title}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {request.fields.map((f, i) => (
              <TextField key={f.name} label={f.label} required={f.required} autoFocus={i === 0}
                select={!!f.options} type={f.type} value={values[f.name] ?? ''}
                slotProps={f.type === 'date' ? { inputLabel: { shrink: true } } : undefined}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}>
                {f.options?.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
              </TextField>
            ))}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => close(null)}>Back</Button>
          <Button type="submit" variant="contained" disabled={missing}>{request.confirm}</Button>
        </DialogActions>
      </form>
    </Dialog>
  )
  return { ask, promptDialog }
}
