import type { EmployerApplicant, EmployerJob } from './store'
import type { OrgCandidateRecord, VendorApplicant, VendorJob } from './vendorApi'

export function vendorJobToEmployerJob(job: VendorJob, createdByEmail: string): EmployerJob {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    roleTrack: job.roleTrack || job.title,
    experienceLevel: job.experienceLevel || '',
    location: job.location || '',
    jobDescription: job.jobDescription || '',
    requiredSkills: job.requiredSkills || [],
    createdByEmail,
    createdAt: job.createdAt,
    shareableCode: job.shareableCode,
    companySlug: job.companySlug,
    ...(job.status ? { status: job.status } : {}),
  }
}

/** Backend application status → employer dashboard label. */
export function mapApplicantStatusFromApi(status: string): EmployerApplicant['status'] {
  const map: Record<string, EmployerApplicant['status']> = {
    applied: 'New',
    interviewed: 'In Review',
    shortlisted: 'Shortlisted',
    rejected: 'Rejected',
    withdrawn: 'Withdrawn',
  }
  return map[status] || 'New'
}

export function mapApplicantStatusToApi(status: EmployerApplicant['status']): string {
  const map: Record<EmployerApplicant['status'], string> = {
    New: 'applied',
    'In Review': 'interviewed',
    Shortlisted: 'shortlisted',
    Interviewing: 'interviewed',
    Rejected: 'rejected',
    Withdrawn: 'withdrawn',
  }
  return map[status] || 'applied'
}

export function mapVendorApplicant(a: VendorApplicant): EmployerApplicant {
  const statusMap: Record<string, EmployerApplicant['status']> = {
    applied: 'New',
    interviewed: 'In Review',
    shortlisted: 'Shortlisted',
    rejected: 'Rejected',
    withdrawn: 'Withdrawn',
  }
  const interviewResult = a.data.interviewResult as EmployerApplicant['interviewResult']
  const overallFromInterview =
    typeof a.data.interviewScore === 'number'
      ? a.data.interviewScore
      : typeof interviewResult?.overall === 'number'
        ? interviewResult.overall
        : undefined
  return {
    id: a.id,
    jobId: a.jobId,
    jobTitle: a.data.jobTitle || '',
    company: a.data.company || '',
    candidateName: a.data.candidateName || a.candidateEmail,
    candidateEmail: a.candidateEmail,
    candidatePhone: a.data.candidatePhone || '',
    role:
      a.data.candidateRole ||
      a.data.roleTrack ||
      interviewResult?.role ||
      a.data.jobTitle ||
      '',
    experienceYears: a.data.experienceYears || '',
    noticePeriod: a.data.noticePeriod || '',
    resumeName: a.data.resumeName || null,
    resumeText: a.data.resumeText,
    ...(a.data.resumeStoragePath ? { resumeStoragePath: a.data.resumeStoragePath } : {}),
    ...(a.data.resumeFileId ? { resumeFileId: a.data.resumeFileId } : {}),
    interviewResult,
    aiScore: overallFromInterview,
    atsScore: a.data.atsScore,
    jdMatchScore: a.data.jdMatchScore,
    primarySkills: a.data.primarySkills,
    matchedSkills: a.data.matchedSkills,
    missingSkills: a.data.missingSkills,
    source: a.data.source ?? undefined,
    interviewSource: a.data.interviewSource,
    appliedAt: a.appliedAt,
    status: statusMap[a.status] || 'New',
    rank: a.rank ?? null,
    roleSkillsFit: a.rankRoleSkillsFit ?? null,
    interviewCompletedAt: a.interviewCompletedAt ?? null,
  }
}

/** Client-side guard: never show vendor/recruiter rows on the job seeker candidate page. */
export function isJobSeekerCandidateRecord(c: OrgCandidateRecord): boolean {
  const email = c.candidateEmail.trim().toLowerCase()
  if (!email) return false
  if (email.includes('employer@') || email.includes('admin@') || email.includes('recruiter@')) {
    return false
  }
  const name = (c.candidateName || '').toLowerCase()
  if (name.includes('recruiter') && name.includes('employer')) return false
  return true
}

export function filterJobSeekerCandidates(records: OrgCandidateRecord[]): OrgCandidateRecord[] {
  return records.filter(isJobSeekerCandidateRecord)
}

/**
 * Candidates who belong to this organisation (applied to its jobs, shared an interview, or sit in its talent vault).
 * The candidate directory also lists platform-wide job seekers ("platform" / "talent") for search; those must not
 * count as this organisation's pipeline, applications or activity.
 */
export function isOwnOrgCandidate(c: Pick<OrgCandidateRecord, 'source'>): boolean {
  return c.source !== 'platform' && c.source !== 'talent'
}

export function mapOrgCandidate(c: OrgCandidateRecord): EmployerApplicant {
  const interviewResult = c.interviewResult as EmployerApplicant['interviewResult']
  const overall =
    typeof interviewResult?.overall === 'number' ? interviewResult.overall : undefined
  return {
    id: c.id,
    jobId: c.jobId || '',
    jobTitle: c.jobTitle || '',
    company: c.company || '',
    candidateName: c.candidateName || c.candidateEmail,
    candidateEmail: c.candidateEmail,
    candidatePhone: c.candidatePhone || '',
    currentLocation: c.currentLocation || c.candidateLocation || '',
    role: c.candidateRole || '',
    currentRole: c.currentRole || '',
    whoAreYou: c.whoAreYou || '',
    ...(c.experienceSummary ? { experienceSummary: c.experienceSummary } : {}),
    ...(c.keyStrengths ? { keyStrengths: c.keyStrengths } : {}),
    ...(c.workMode ? { workMode: c.workMode } : {}),
    ...(c.salaryExpectation ? { salaryExpectation: c.salaryExpectation } : {}),
    ...(c.preferredLocations?.length ? { preferredLocations: c.preferredLocations } : {}),
    ...(c.preferredRoles?.length ? { preferredRoles: c.preferredRoles } : {}),
    ...(c.workExperiences?.length ? { workExperiences: c.workExperiences } : {}),
    ...(c.education?.length ? { education: c.education } : {}),
    ...(c.certifications?.length ? { certifications: c.certifications } : {}),
    ...(c.achievements?.length ? { achievements: c.achievements } : {}),
    ...(c.awards?.length ? { awards: c.awards } : {}),
    ...(c.interviewSessionStatus ? { interviewSessionStatus: c.interviewSessionStatus } : {}),
    experienceYears: c.experienceYears || '',
    noticePeriod: c.noticePeriod || '',
    resumeName: c.resumeName || null,
    resumeText: (c.resumeText || c.resumePublicText || '').trim(),
    candidateUserId: c.candidateUserId || null,
    hasResumeFile: Boolean(c.hasResumeFile),
    interviewResult,
    aiScore: overall,
    atsScore: c.atsScore,
    jdMatchScore: c.jdMatchScore,
    primarySkills: c.primarySkills,
    appliedAt: c.appliedAt,
    status: (c.status as EmployerApplicant['status']) || 'New',
    interviewRecordingAvailable: Boolean(c.interviewRecordingAvailable),
    ...(c.source ? { recordSource: c.source } : {}),
    ...(c.appliedJobIds?.length ? { appliedJobIds: c.appliedJobIds } : {}),
    // Statuses arrive as labels ("New", "In Review", "Shortlisted"), like the row's own status.
    ...(c.applications?.length ? { applications: c.applications } : {}),
    ...(c.interviewJobId !== undefined ? { interviewJobId: c.interviewJobId } : {}),
  } as EmployerApplicant
}

export function resumeDisplayLabel(app: EmployerApplicant): string {
  if (app.resumeName?.trim()) return app.resumeName.trim()
  if (app.resumeText?.trim()) return 'Resume'
  return '—'
}

export function hasResumeContent(app: EmployerApplicant): boolean {
  const extra = app as EmployerApplicant & { resumeStoragePath?: string; resumeFileId?: string }
  return Boolean(
    app.resumeName?.trim() ||
      app.resumeText?.trim() ||
      extra.resumeStoragePath?.trim() ||
      extra.resumeFileId?.trim(),
  )
}

export function hasHireRightReport(app: EmployerApplicant): boolean {
  return Boolean(app.interviewResult)
}

export function hasInterviewRecording(app: EmployerApplicant): boolean {
  return Boolean(app.interviewRecordingAvailable)
}

/** The resume text is plain text: "Kavya_Iyer_Resume.pdf" becomes "Kavya_Iyer_Resume.txt", never a .pdf that won't open. */
export function resumeTextFileName(app: Pick<EmployerApplicant, 'resumeName' | 'candidateName'>): string {
  const base = (app.resumeName || '').trim().replace(/\.[a-z0-9]{1,5}$/i, '') || `${app.candidateName.trim().replace(/\s+/g, '_')}_resume`
  return `${base}.txt`
}

export function downloadResumeFile(app: EmployerApplicant) {
  const text = app.resumeText?.trim()
  if (!text) return
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = resumeTextFileName(app)
  a.click()
  URL.revokeObjectURL(url)
}

export function hireRightReportPdfName(candidateName: string): string {
  const base = candidateName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `${base || 'candidate'}-fyntalent-report.pdf`
}

/** "6" → "6 yrs" for the report header; anything already worded ("4 years", "Fresher") is kept. */
export function experienceText(value: string | undefined): string {
  const v = String(value ?? '').trim()
  if (!/^\d+(\.\d+)?$/.test(v)) return v
  return `${v} ${Number(v) === 1 ? 'yr' : 'yrs'}`
}
