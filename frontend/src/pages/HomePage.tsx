import './home/LandingStyles.css'
import { JobLinkNotice } from '../components/JobLinkNotice'
import {
  CandidatesBand,
  ExperienceBand,
  FeaturesBand,
  HeroBand,
  JourneyBand,
  LandingFooter,
  LandingNav,
  PortalBand,
  PricingBand,
  ProductBand,
  RecruitersBand,
  SecurityBand,
  TrustBand,
} from './home/LandingSections'

/**
 * Public 3D landing page ported from the HIRE RIGHT / FynTalent experience and wired end-to-end
 * to all application flows (/signup, /login, /organizations, /organizations/signup, /pricing,
 * /career-view, /solutions, /why, /contact, /privacy, /terms).
 */
export function HomePage() {
  return (
    <div className="hrLanding">
      <a
        href="#top"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:text-black"
      >
        Skip to content
      </a>

      <LandingNav />

      <main id="top" tabIndex={-1}>
        <div className="relative z-30 mx-auto max-w-[1280px] px-6 md:px-10">
          <JobLinkNotice />
        </div>
        <HeroBand />
        <TrustBand />
        <JourneyBand />
        <FeaturesBand />
        <ExperienceBand />
        <CandidatesBand />
        <RecruitersBand />
        <ProductBand />
        <SecurityBand />
        <PricingBand />
        <PortalBand />
      </main>

      <LandingFooter />
    </div>
  )
}
