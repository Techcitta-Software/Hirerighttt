import { useEffect, useMemo, useState } from 'react'
import type { IndexedApplicant } from '../../lib/applicantSearch'
import {
  analyzeResumeSkills,
  buildExtractedResumeDocument,
  searchResumeSections,
  type ResumeSectionKey,
  type ResumeSkillSort,
} from '../../lib/resumeTextSearch'
import { HrIcon } from '../HrIcon'
import { Highlighted } from './Highlighted'
import { ResumeFilePreview } from './ResumeFilePreview'
import styles from './Applicants.module.css'

type Props = {
  row: IndexedApplicant
  pageTerms: string[]
  canOriginal: boolean
  originalResume: boolean
  fileMissing: boolean
  fileName: string
  downloadDisabled: boolean
  busy?: string
  onDownload: () => void
  onMissingFile: () => void
  onGoProfile: () => void
}

export function ResumeTabWorkspace({
  row,
  pageTerms,
  canOriginal,
  originalResume,
  fileMissing,
  fileName,
  downloadDisabled,
  busy = '',
  onDownload,
  onMissingFile,
  onGoProfile,
}: Props) {
  const a = row.applicant
  const hasOriginal = canOriginal && !fileMissing

  const [userView, setUserView] = useState<'original' | 'extracted' | null>(null)
  const [fileFailed, setFileFailed] = useState(false)
  const [retryNonce, setRetryNonce] = useState(0)

  const [localQuery, setLocalQuery] = useState('')
  const [sectionFilter, setSectionFilter] = useState<ResumeSectionKey | 'all'>('all')
  const [onlyMatching, setOnlyMatching] = useState(false)
  const [skillSort, setSkillSort] = useState<ResumeSkillSort>('mentions')
  const [skillFilter, setSkillFilter] = useState('')
  const [activeMatchIdx, setActiveMatchIdx] = useState(0)
  const [copiedText, setCopiedText] = useState(false)

  const mergedSkills = useMemo(
    () => [
      ...row.skills,
      ...(a.primarySkills || []),
      ...(a.matchedSkills || []),
      ...(a.missingSkills || []),
    ],
    [row.skills, a.primarySkills, a.matchedSkills, a.missingSkills],
  )
  const doc = useMemo(() => buildExtractedResumeDocument(a, mergedSkills), [a, mergedSkills])
  const hasExtracted = doc.source !== 'empty'

  // Auto-select extracted view when no original file exists or storage fails, or once the user searches/filters.
  const effectiveView: 'original' | 'extracted' =
    !hasOriginal || fileFailed
      ? hasExtracted
        ? 'extracted'
        : 'original'
      : (userView ?? 'original')

  const search = useMemo(
    () => searchResumeSections(doc, localQuery, sectionFilter, onlyMatching),
    [doc, localQuery, sectionFilter, onlyMatching],
  )

  const skillStats = useMemo(
    () => analyzeResumeSkills(doc, mergedSkills, skillSort),
    [doc, mergedSkills, skillSort],
  )

  const visibleSkills = useMemo(() => {
    const q = skillFilter.trim().toLowerCase()
    if (!q) return skillStats
    return skillStats.filter((s) => s.skill.toLowerCase().includes(q))
  }, [skillStats, skillFilter])

  const matchingLineIds = useMemo(() => {
    const ids: string[] = []
    for (const sec of search.visibleSections) {
      for (const line of sec.lines) {
        if (line.hasMatch) ids.push(line.id)
      }
    }
    return ids
  }, [search.visibleSections])

  const safeMatchIdx = matchingLineIds.length ? Math.min(activeMatchIdx, matchingLineIds.length - 1) : 0
  const focusedLineId = matchingLineIds[safeMatchIdx] ?? null

  // Highlight page-level search terms lightly in Extracted view even before typing locally.
  const highlightTerms = search.terms.length ? search.terms : pageTerms

  useEffect(() => {
    if (!copiedText) return
    const timer = window.setTimeout(() => setCopiedText(false), 1800)
    return () => window.clearTimeout(timer)
  }, [copiedText])

  // Keep empty state only when neither an original stored file nor any extracted/profile resume data exists.
  if (!hasOriginal && !hasExtracted) {
    return (
      <div className={styles.resumeEmpty} data-testid="resume-empty">
        <span className={styles.resumeEmptyIcon} aria-hidden="true">
          <HrIcon name="document" size={22} />
        </span>
        <h3 className={styles.resumeEmptyTitle}>No resume file uploaded</h3>
        <p>
          {a.resumeText?.trim()
            ? 'Their skills, experience and education are in the Profile tab.'
            : 'Profile details appear in the Profile tab once they add a resume.'}
        </p>
        <button type="button" className={styles.actBtn} onClick={onGoProfile}>
          Go to Profile
        </button>
      </div>
    )
  }

  function revealExtractedForFiltering() {
    if (hasExtracted && effectiveView !== 'extracted') {
      setUserView('extracted')
    }
  }

  function applyQuery(next: string) {
    setLocalQuery(next)
    setActiveMatchIdx(0)
    if (next.trim()) revealExtractedForFiltering()
  }

  function toggleSkillSearch(skill: string) {
    const quoted = /\s/.test(skill) ? `"${skill}"` : skill
    const same =
      localQuery.trim().toLowerCase() === skill.toLowerCase() ||
      localQuery.trim().toLowerCase() === quoted.toLowerCase()
    applyQuery(same ? '' : quoted)
  }

  function selectSection(key: ResumeSectionKey | 'all') {
    setSectionFilter(key)
    setActiveMatchIdx(0)
    if (key !== 'all') revealExtractedForFiltering()
  }

  function toggleOnlyMatching(checked: boolean) {
    setOnlyMatching(checked)
    setActiveMatchIdx(0)
    if (checked) revealExtractedForFiltering()
  }

  function stepMatch(delta: number) {
    if (!matchingLineIds.length) return
    const nextIdx = (safeMatchIdx + delta + matchingLineIds.length) % matchingLineIds.length
    setActiveMatchIdx(nextIdx)
    const id = matchingLineIds[nextIdx]
    const el = document.getElementById(`resume-line-${id}`)
    if (el) {
      const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      el.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' })
    }
  }

  function resetAllFilters() {
    setLocalQuery('')
    setSectionFilter('all')
    setOnlyMatching(false)
    setSkillFilter('')
    setActiveMatchIdx(0)
  }

  async function onCopyExtracted() {
    if (!doc.fullText) return
    try {
      await navigator.clipboard.writeText(doc.fullText)
      setCopiedText(true)
    } catch {
      /* Clipboard unavailable in non-HTTPS/SSR contexts. */
    }
  }

  const hasActiveFilter = Boolean(localQuery.trim() || sectionFilter !== 'all' || onlyMatching)
  const displayFileName = hasOriginal ? fileName : a.resumeName || 'Extracted resume'

  return (
    <div className={styles.resumeSplit} data-testid="resume-workspace">
      <div className={styles.resumeMainPane}>
        <div className={styles.resumeCanvasInline}>
          <div className={styles.resumeBar}>
            <span className={styles.resumeFileName} title={displayFileName}>
              <HrIcon name="document" size={14} />
              <span>{displayFileName}</span>
            </span>

            <div className={styles.resumeBarActions}>
              {hasOriginal && hasExtracted ? (
                <div className={styles.resumeViewToggle} role="group" aria-label="Resume view mode">
                  <button
                    type="button"
                    className={`${styles.resumeViewBtn} ${effectiveView === 'original' ? styles.resumeViewBtnActive : ''}`}
                    aria-pressed={effectiveView === 'original'}
                    onClick={() => {
                      setFileFailed(false)
                      setUserView('original')
                    }}
                  >
                    Original file
                  </button>
                  <button
                    type="button"
                    className={`${styles.resumeViewBtn} ${effectiveView === 'extracted' ? styles.resumeViewBtnActive : ''}`}
                    aria-pressed={effectiveView === 'extracted'}
                    onClick={() => setUserView('extracted')}
                  >
                    Extracted (OCR)
                  </button>
                </div>
              ) : null}

              {hasExtracted && effectiveView === 'extracted' ? (
                <button
                  type="button"
                  className={styles.actBtn}
                  onClick={() => void onCopyExtracted()}
                  aria-label="Copy extracted resume text"
                >
                  <HrIcon name={copiedText ? 'check' : 'clipboard'} size={14} />
                  {copiedText ? 'Copied' : 'Copy text'}
                </button>
              ) : null}

              <button
                type="button"
                className={styles.actBtn}
                onClick={onDownload}
                disabled={downloadDisabled}
                aria-label={`Download ${a.candidateName}'s original resume`}
              >
                <HrIcon name="download" size={14} /> {busy === 'download' ? 'Downloading…' : 'Download'}
              </button>
            </div>
          </div>

          {fileFailed && hasExtracted ? (
            <div className={styles.resumeFallbackBanner} role="status">
              <HrIcon name="warning" size={15} />
              <span>Original file couldn’t be loaded from storage — showing searchable extracted text instead.</span>
              {hasOriginal ? (
                <button
                  type="button"
                  className={styles.resumeTextLinkBtn}
                  onClick={() => {
                    setFileFailed(false)
                    setRetryNonce((n) => n + 1)
                    setUserView('original')
                  }}
                >
                  Retry file
                </button>
              ) : null}
            </div>
          ) : null}

          {effectiveView === 'original' && hasOriginal ? (
            <div className={styles.resumeSheet}>
              <ResumeFilePreview
                key={`${a.id}-${retryNonce}`}
                candidateEmail={a.candidateEmail}
                candidateUserId={originalResume ? a.candidateUserId : undefined}
                candidateName={a.candidateName}
                onDownload={onDownload}
                onMissing={onMissingFile}
                onFailed={() => setFileFailed(true)}
              />
            </div>
          ) : (
            <div className={styles.resumeExtracted} data-testid="resume-extracted-text">
              <div className={styles.resumeExtractedMeta}>
                <span className={styles.resumeOcrBadge}>
                  <HrIcon name="sparkle" size={12} />
                  {doc.source === 'resumeText' ? 'Extracted OCR text' : 'Structured profile extract'}
                </span>
                {search.terms.length ? (
                  <div className={styles.resumeMatchNav}>
                    <span className={styles.resumeMatchCount} aria-live="polite">
                      {search.totalMatches > 0
                        ? `${search.totalMatches} match${search.totalMatches === 1 ? '' : 'es'} in ${matchingLineIds.length} line${matchingLineIds.length === 1 ? '' : 's'}`
                        : 'No matches'}
                    </span>
                    {matchingLineIds.length > 0 ? (
                      <>
                        <button
                          type="button"
                          className={styles.resumeNavMiniBtn}
                          onClick={() => stepMatch(-1)}
                          aria-label="Previous match"
                        >
                          Prev ({safeMatchIdx + 1}/{matchingLineIds.length})
                        </button>
                        <button
                          type="button"
                          className={styles.resumeNavMiniBtn}
                          onClick={() => stepMatch(1)}
                          aria-label="Next match"
                        >
                          Next
                        </button>
                      </>
                    ) : null}
                  </div>
                ) : (
                  <span className={styles.resumeSectionHint}>
                    {doc.sections.length} section{doc.sections.length === 1 ? '' : 's'} extracted · Use the right panel to search or filter
                  </span>
                )}
              </div>

              {search.visibleSections.length > 0 ? (
                <div className={styles.resumeSectionsList}>
                  {search.visibleSections.map((sec) => (
                    <section key={`${sec.key}-${sec.label}`} className={styles.resumeSectionBlock}>
                      <header className={styles.resumeSectionHead}>
                        <h3 className={styles.resumeSectionTitle}>{sec.label}</h3>
                        {sec.matchCount > 0 ? (
                          <span className={styles.resumeSectionBadge}>
                            {sec.matchCount} match{sec.matchCount === 1 ? '' : 'es'}
                          </span>
                        ) : null}
                      </header>
                      <div className={styles.resumeSectionLines}>
                        {sec.lines.map((line) => {
                          const isFocused = focusedLineId === line.id
                          return (
                            <p
                              key={line.id}
                              id={`resume-line-${line.id}`}
                              className={[
                                styles.resumeLine,
                                line.isBullet ? styles.resumeLineBullet : '',
                                line.hasMatch ? styles.resumeLineHit : '',
                                isFocused ? styles.resumeLineFocused : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                            >
                              <Highlighted text={line.text} terms={highlightTerms} />
                            </p>
                          )
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              ) : (
                <div className={styles.resumeNoMatch}>
                  <p>No lines in this resume match your current search or section filter.</p>
                  {hasActiveFilter ? (
                    <button type="button" className={styles.actBtn} onClick={resetAllFilters}>
                      Reset filters
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <aside className={styles.resumeRightPanel} aria-label="Resume search and filters" data-testid="resume-filter-panel">
        <div className={styles.resumeFilterCard}>
          <div className={styles.resumeFilterHead}>
            <h3 className={styles.resumeFilterTitle}>
              <HrIcon name="search" size={14} /> Search & filter resume
            </h3>
            {hasActiveFilter ? (
              <button type="button" className={styles.resumeClearLink} onClick={resetAllFilters}>
                Clear all
              </button>
            ) : null}
          </div>

          <div className={styles.resumeSearchWrap}>
            <input
              type="search"
              className={styles.resumeSearchInput}
              value={localQuery}
              onChange={(e) => applyQuery(e.target.value)}
              placeholder="Search keyword, skill, or tool…"
              aria-label="Search inside resume"
              data-testid="resume-keyword-search"
            />
            {localQuery ? (
              <button
                type="button"
                className={styles.resumeSearchClear}
                onClick={() => applyQuery('')}
                aria-label="Clear resume search"
              >
                <HrIcon name="close" size={12} />
              </button>
            ) : null}
          </div>

          <p className={styles.resumeSearchSyntax}>
            Supports comma-separated words, <code>&quot;exact phrase&quot;</code>, <code>OR</code>, or <code>-exclude</code>.
          </p>

          {pageTerms.length > 0 && !localQuery.trim() ? (
            <div className={styles.resumePageTerms}>
              <span className={styles.resumeSubLabel}>From candidate search:</span>
              <div className={styles.resumeChipWrap}>
                {pageTerms.map((term) => (
                  <button
                    key={term}
                    type="button"
                    className={styles.resumeQuickTermBtn}
                    onClick={() => applyQuery(/\s/.test(term) ? `"${term}"` : term)}
                  >
                    + {term}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <label className={styles.resumeOnlyMatchesToggle}>
            <input
              type="checkbox"
              checked={onlyMatching}
              onChange={(e) => toggleOnlyMatching(e.target.checked)}
              data-testid="resume-only-matches-toggle"
            />
            <span>Show matching lines only</span>
          </label>
        </div>

        {doc.sections.length > 0 ? (
          <div className={styles.resumeFilterCard}>
            <div className={styles.resumeFilterHead}>
              <h3 className={styles.resumeFilterTitle}>Filter by section</h3>
              <span className={styles.resumeCountMuted}>{doc.sections.length}</span>
            </div>
            <div className={styles.resumeSectionChips} role="group" aria-label="Resume sections">
              <button
                type="button"
                className={`${styles.resumeSectionChip} ${sectionFilter === 'all' ? styles.resumeSectionChipActive : ''}`}
                aria-pressed={sectionFilter === 'all'}
                onClick={() => selectSection('all')}
              >
                <span>All sections</span>
                <span className={styles.resumeChipCount}>
                  {search.terms.length
                    ? search.sectionSummaries.reduce((acc, s) => acc + s.matchCount, 0)
                    : search.sectionSummaries.reduce((acc, s) => acc + s.lineCount, 0)}
                </span>
              </button>
              {search.sectionSummaries.map((sec) => {
                const count = search.terms.length ? sec.matchCount : sec.lineCount
                return (
                  <button
                    key={`${sec.key}-${sec.label}`}
                    type="button"
                    className={`${styles.resumeSectionChip} ${sectionFilter === sec.key ? styles.resumeSectionChipActive : ''}`}
                    aria-pressed={sectionFilter === sec.key}
                    onClick={() => selectSection(sectionFilter === sec.key ? 'all' : sec.key)}
                  >
                    <span>{sec.label}</span>
                    <span className={styles.resumeChipCount}>{count}</span>
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        {skillStats.length > 0 ? (
          <div className={styles.resumeFilterCard}>
            <div className={styles.resumeFilterHead}>
              <h3 className={styles.resumeFilterTitle}>Skills in resume ({skillStats.length})</h3>
              <select
                className={styles.resumeSortSelect}
                value={skillSort}
                onChange={(e) => setSkillSort(e.target.value as ResumeSkillSort)}
                aria-label="Sort resume skills"
                data-testid="resume-skill-sort"
              >
                <option value="mentions">Most mentioned</option>
                <option value="alpha-asc">A – Z</option>
                <option value="alpha-desc">Z – A</option>
              </select>
            </div>

            {skillStats.length > 8 ? (
              <input
                type="search"
                className={styles.resumeMiniFilter}
                value={skillFilter}
                onChange={(e) => setSkillFilter(e.target.value)}
                placeholder="Filter skills list…"
                aria-label="Filter skills list"
              />
            ) : null}

            <div className={styles.resumeSkillsList} data-testid="resume-skills-filter-list">
              {visibleSkills.map((item) => {
                const normalizedQuery = localQuery.trim().replace(/^"|"$/g, '').toLowerCase()
                const active = normalizedQuery === item.skill.toLowerCase()
                return (
                  <button
                    key={item.skill}
                    type="button"
                    className={[
                      styles.resumeSkillPill,
                      item.inResume ? styles.resumeSkillPillInResume : styles.resumeSkillPillMissing,
                      active ? styles.resumeSkillPillActive : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    aria-pressed={active}
                    onClick={() => toggleSkillSearch(item.skill)}
                    title={
                      item.inResume
                        ? `Found ${item.mentions} time${item.mentions === 1 ? '' : 's'} in extracted resume — click to search`
                        : 'Listed on profile (not found verbatim in extracted text) — click to search'
                    }
                  >
                    <span className={styles.resumeSkillName}>{item.skill}</span>
                    <span className={styles.resumeSkillCount}>{item.mentions}</span>
                  </button>
                )
              })}
              {visibleSkills.length === 0 ? (
                <p className={styles.resumeSkillsEmpty}>No matching skills in this list.</p>
              ) : null}
            </div>
          </div>
        ) : null}
      </aside>
    </div>
  )
}
