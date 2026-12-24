import { describe, expect, test, vi } from 'vitest'
import type React from 'react'
import { act, renderHook } from '@testing-library/react'
import { MAX_KEY_TERMS, MAX_KEY_TERM_WORDS } from '@/contracts/api'
import { useKeyTermsField } from '@/lib/capture/useKeyTermsField'

const termsAtLimit = Array.from({ length: MAX_KEY_TERMS }, (_, index) => `term-${index}`)

function keyDown(key: string) {
  return { key, preventDefault: vi.fn() } as unknown as React.KeyboardEvent<HTMLInputElement>
}

function renderField(keyTerms: string[]) {
  const onKeyTermsChange = vi.fn()
  const { result } = renderHook(() => useKeyTermsField({ keyTerms, onKeyTermsChange }))
  return { result, onKeyTermsChange }
}

describe('useKeyTermsField', () => {
  test('adds terms and clears the input when within the limit', () => {
    const { result, onKeyTermsChange } = renderField(['alpha'])

    act(() => result.current.setKeyTermInput('beta, gamma'))
    act(() => result.current.handleAddTermClick())

    expect(onKeyTermsChange).toHaveBeenCalledWith(['alpha', 'beta', 'gamma'])
    expect(result.current.keyTermInput).toBe('')
    expect(result.current.keyTermsError).toBeNull()
  })

  test('refuses a term longer than six words, keeping the input for editing', () => {
    const { result, onKeyTermsChange } = renderField(['alpha'])

    act(() => result.current.setKeyTermInput('beta, the annual general meeting of our shareholders'))
    act(() => result.current.handleAddTermClick())

    expect(onKeyTermsChange).not.toHaveBeenCalled()
    expect(result.current.keyTermInput).toBe('beta, the annual general meeting of our shareholders')
    expect(result.current.keyTermsError).toBe(`Key terms can be at most ${MAX_KEY_TERM_WORDS} words.`)

    act(() => result.current.setKeyTermInput('annual general meeting of our shareholders'))
    act(() => result.current.handleAddTermClick())
    expect(onKeyTermsChange).toHaveBeenCalledWith(['alpha', 'annual general meeting of our shareholders'])
    expect(result.current.keyTermsError).toBeNull()
  })

  test('refuses a term over 100 characters, as the create route would', () => {
    const { result, onKeyTermsChange } = renderField([])
    const long = 'x'.repeat(101)

    act(() => result.current.setKeyTermInput(long))
    act(() => result.current.handleAddTermClick())

    expect(onKeyTermsChange).not.toHaveBeenCalled()
    expect(result.current.keyTermInput).toBe(long)
    expect(result.current.keyTermsError).toBe('Key terms can be at most 100 characters.')
  })

  test('keeps rejected input for editing when the Add button would exceed the limit', () => {
    const { result, onKeyTermsChange } = renderField(termsAtLimit)

    act(() => result.current.setKeyTermInput('one-too-many'))
    act(() => result.current.handleAddTermClick())

    expect(onKeyTermsChange).not.toHaveBeenCalled()
    expect(result.current.keyTermInput).toBe('one-too-many')
    expect(result.current.keyTermsError).toMatch(`exceed the ${MAX_KEY_TERMS}-term limit`)
  })

  test('keeps rejected input for editing when Enter would exceed the limit', () => {
    const { result, onKeyTermsChange } = renderField(termsAtLimit)

    act(() => result.current.setKeyTermInput('one-too-many'))
    act(() => result.current.handleKeyTermKeyDown(keyDown('Enter')))

    expect(onKeyTermsChange).not.toHaveBeenCalled()
    expect(result.current.keyTermInput).toBe('one-too-many')
    expect(result.current.keyTermsError).not.toBeNull()
  })

  test('clears whitespace-only input without reporting an error', () => {
    const { result, onKeyTermsChange } = renderField([])

    act(() => result.current.setKeyTermInput('  ,  '))
    act(() => result.current.handleKeyTermKeyDown(keyDown(',')))

    expect(onKeyTermsChange).not.toHaveBeenCalled()
    expect(result.current.keyTermInput).toBe('')
    expect(result.current.keyTermsError).toBeNull()
  })
})
