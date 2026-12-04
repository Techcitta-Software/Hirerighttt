import { useState, type ReactNode } from 'react'
import {
  interviewerPhotoStatus,
  markInterviewerPhoto,
  type InterviewerPersona,
} from '../../lib/interviewerPersona'

export type InterviewerPortraitProps = {
  persona: InterviewerPersona
  /** 'small' = the 192² head-and-shoulders crop (circles); 'large' = the 640² full frame (call tile). */
  size?: 'small' | 'large'
  /** With size 'large': phones (≤640px, where the call tile is a small circle) get the small crop instead. */
  smallOnPhone?: boolean
  /** Rendered pixel size (sets width/height to avoid layout shift). */
  px: number
  /** Empty when the surrounding element already names the interviewer (decorative). */
  alt: string
  className?: string
  /** Above-the-fold images (home hero) load eagerly; everything else lazily. */
  eager?: boolean
  /** Shown instead of the photo when it is missing or fails to load. Defaults to the name's initial. */
  fallback?: ReactNode
  /** Display name for the default fallback initial, as written (e.g. "ava" -> "a"). Defaults to the persona name. */
  name?: string
}

/** One persona photo with a graceful fallback. A failed URL is remembered for the page, so it is not retried. */
export function InterviewerPortrait({
  persona,
  size = 'small',
  smallOnPhone = false,
  px,
  alt,
  className,
  eager = false,
  fallback,
  name,
}: InterviewerPortraitProps) {
  const src = size === 'large' ? persona.photo : persona.photoSmall
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const failed = failedSrc === src || interviewerPhotoStatus(src) === 'missing'

  if (failed) {
    return (
      <>
        {fallback ?? (
          <span
            data-fallback="initial"
            role={alt ? 'img' : undefined}
            aria-label={alt || undefined}
            aria-hidden={alt ? undefined : true}
          >
            {(name ?? persona.name).charAt(0)}
          </span>
        )}
      </>
    )
  }

  const img = (
    <img
      className={className}
      src={src}
      alt={alt}
      width={px}
      height={px}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      draggable={false}
      onLoad={() => markInterviewerPhoto(src, 'ok')}
      onError={() => {
        markInterviewerPhoto(src, 'missing')
        setFailedSrc(src)
      }}
    />
  )
  if (size !== 'large' || !smallOnPhone) return img
  return (
    <picture style={{ display: 'contents' }}>
      <source media="(max-width: 640px)" srcSet={persona.photoSmall} />
      {img}
    </picture>
  )
}
