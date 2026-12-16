import { Link } from 'react-router-dom'
import { prefetchOnIntent } from '../routeImports'
import { BrandLogo } from './BrandLogo'
import styles from './MarketingFooter.module.css'

type FooterColumn = {
  title: string
  links: readonly ({ label: string; to: string } | { label: string; href: string })[]
}

const FOOTER_COLUMNS: readonly FooterColumn[] = [
  {
    title: 'Pages',
    links: [
      { label: 'Home', to: '/' },
      { label: 'Why us?', to: '/why' },
      { label: 'Pricing', to: '/pricing' },
      { label: '360° Report', to: '/career-view' },
      { label: 'Organisations', to: '/organizations' },
    ],
  },
  {
    title: 'Platform',
    links: [
      { label: 'Solutions', to: '/solutions' },
      { label: 'Candidate portal', to: '/signup' },
      { label: 'Employer portal', to: '/organizations/signup' },
      { label: 'Book a demo', to: '/contact?demo=1' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { label: 'Privacy Policy', to: '/privacy' },
      { label: 'Terms & Conditions', to: '/terms' },
      { label: 'Cookie Policy', to: '/cookies' },
    ],
  },
  {
    title: 'Account',
    links: [
      { label: 'Sign Up', to: '/signup' },
      { label: 'Login', to: '/login' },
      { label: 'Forgot Password', to: '/forgot-password' },
      { label: 'Contact us', to: '/contact' },
    ],
  },
] as const

export function MarketingFooter({ onHomeClick }: { onHomeClick?: () => void } = {}) {
  const year = new Date().getFullYear()

  return (
    <footer className={styles.footer}>
      <div className={styles.ambientGlow} aria-hidden="true" />
      <div className={styles.inner}>
        <div className={styles.topGrid}>
          <div className={styles.brandCol}>
            <BrandLogo to="/" size="md" dark showTagline className={styles.brandLink} onClick={onHomeClick} />
            <p className={styles.copyright}>© {year} FynTalent. All rights reserved.</p>
            <p className={styles.tagline}>
              Your personal AI career companion — structured interviews that help the right talent stand out.
            </p>
          </div>

          <nav className={styles.columnsGrid} aria-label="Footer">
            {FOOTER_COLUMNS.map((col) => (
              <div key={col.title} className={styles.column}>
                <h2 className={styles.colTitle}>{col.title}</h2>
                <ul className={styles.colList}>
                  {col.links.map((item) => (
                    <li key={item.label}>
                      {'to' in item ? (
                        <Link
                          to={item.to}
                          className={styles.link}
                          onClick={item.to === '/' ? onHomeClick : undefined}
                          {...prefetchOnIntent(item.to)}
                        >
                          {item.label}
                        </Link>
                      ) : (
                        <a href={item.href} className={styles.link}>
                          {item.label}
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
      </div>

      <div className={styles.watermarkWrap} aria-hidden="true">
        <span className={styles.watermark}>FynTalent</span>
      </div>
    </footer>
  )
}
