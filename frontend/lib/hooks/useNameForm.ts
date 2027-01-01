import { useState, type FormEvent } from 'react'

/** One name being typed and saved. Trimmed first; a name left unchanged is done without writing. */
export function useNameForm({ initialName, check, errorText, onSubmit, onDone }: {
  initialName: string
  /** What is wrong with the name, already trimmed, or null. Checked before saving. */
  check: (name: string) => string | null
  /** What to say when saving fails. */
  errorText: (error: unknown) => string
  /** Rejects to show an error. */
  onSubmit: (name: string) => Promise<void>
  onDone: () => void
}) {
  const [name, setName] = useState(initialName)
  const [pending, setPending] = useState(false)
  /** A new object for each refusal. */
  const [error, setError] = useState<{ text: string } | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    const problem = check(trimmed)
    if (problem) {
      setError({ text: problem })
      return
    }
    if (trimmed === initialName) {
      onDone()
      return
    }
    setPending(true)
    setError(null)
    try {
      await onSubmit(trimmed)
      onDone()
    } catch (caught) {
      setError({ text: errorText(caught) })
    } finally {
      setPending(false)
    }
  }

  return {
    name,
    change: (next: string) => { setName(next); setError(null) },
    pending,
    error,
    /** Back to `initialName` as it is now. */
    restart: () => { setName(initialName); setError(null) },
    submit,
  }
}
