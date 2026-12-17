import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import styles from './EmailOtpInput.module.css'

export const OTP_LENGTH = 6

interface EmailOtpInputProps {
  id?: string
  value: string
  onChange: (nextValue: string) => void
  onComplete?: (code: string) => void
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
  autoFocus?: boolean
}

/**
 * Accessible 6-digit segmented OTP input with auto-advance, backspace navigation,
 * and full-code paste support.
 */
export function EmailOtpInput({
  id = 'otp-input',
  value,
  onChange,
  onComplete,
  disabled = false,
  invalid = false,
  describedBy,
  autoFocus = true,
}: EmailOtpInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([])
  const [slots, setSlots] = useState<string[]>(() =>
    Array.from({ length: OTP_LENGTH }, (_, idx) => value[idx] ?? ''),
  )

  useEffect(() => {
    const cleanValue = value.replace(/\D/g, '')
    const cleanSlots = slots.join('').replace(/\D/g, '')
    if (value === '' && cleanSlots !== '') {
      setSlots(Array.from({ length: OTP_LENGTH }, () => ''))
      return
    }
    if (cleanValue !== cleanSlots) {
      setSlots(Array.from({ length: OTP_LENGTH }, (_, idx) => cleanValue[idx] ?? ''))
    }
  }, [value, slots])

  useEffect(() => {
    if (!autoFocus || disabled) return
    const timer = window.setTimeout(() => {
      inputRefs.current[0]?.focus()
    }, 30)
    return () => window.clearTimeout(timer)
  }, [autoFocus, disabled])

  function commitDigits(nextSlots: string[]) {
    setSlots(nextSlots)
    const joined = nextSlots.join('').slice(0, OTP_LENGTH)
    onChange(joined)
    if (joined.length === OTP_LENGTH && onComplete) {
      onComplete(joined)
    }
  }

  function handleChange(index: number, raw: string) {
    const cleaned = raw.replace(/\D/g, '')
    if (!cleaned) {
      const next = [...slots]
      next[index] = ''
      commitDigits(next)
      return
    }

    // Handle multi-character input (e.g. mobile autofill or paste into a single box)
    if (cleaned.length > 1) {
      const next = [...slots]
      for (let offset = 0; offset < cleaned.length && index + offset < OTP_LENGTH; offset++) {
        next[index + offset] = cleaned[offset]
      }
      commitDigits(next)
      const focusIdx = Math.min(index + cleaned.length, OTP_LENGTH - 1)
      inputRefs.current[focusIdx]?.focus()
      return
    }

    const next = [...slots]
    next[index] = cleaned
    commitDigits(next)
    if (index < OTP_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus()
    }
  }

  function handleKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Backspace') {
      if (slots[index]) {
        const next = [...slots]
        next[index] = ''
        commitDigits(next)
      } else if (index > 0) {
        const next = [...slots]
        next[index - 1] = ''
        commitDigits(next)
        inputRefs.current[index - 1]?.focus()
      }
      event.preventDefault()
      return
    }
    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault()
      inputRefs.current[index - 1]?.focus()
    } else if (event.key === 'ArrowRight' && index < OTP_LENGTH - 1) {
      event.preventDefault()
      inputRefs.current[index + 1]?.focus()
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH)
    if (!pasted) return
    event.preventDefault()
    const next = Array.from({ length: OTP_LENGTH }, (_, idx) => pasted[idx] ?? '')
    commitDigits(next)
    const focusIdx = Math.min(pasted.length, OTP_LENGTH - 1)
    inputRefs.current[focusIdx]?.focus()
  }

  return (
    <div className={styles.otpGroup} role="group" aria-label="6-digit email verification code">
      {slots.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            inputRefs.current[index] = el
          }}
          id={index === 0 ? id : `${id}-${index + 1}`}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={OTP_LENGTH}
          value={digit}
          disabled={disabled}
          aria-label={`Digit ${index + 1} of ${OTP_LENGTH}`}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(e) => handleChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          onFocus={(e) => e.currentTarget.select()}
          className={`${styles.otpCell} ${invalid ? styles.otpCellInvalid : ''} ${digit ? styles.otpCellFilled : ''}`}
        />
      ))}
    </div>
  )
}
