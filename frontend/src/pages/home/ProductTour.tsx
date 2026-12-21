import { useCallback, useEffect, useRef, useState } from 'react';
import s from './ProductTour.module.css';

interface TourStep {
  eyebrow: string;
  title: string;
  description: string;
  url: string;
  chip: string;
  markTop: string;
}

const TOUR_STEPS: readonly TourStep[] = [
  {
    eyebrow: '01 · CANDIDATE DASHBOARD',
    title: 'Start with a clear home base',
    description:
      'See your interviews, scores and next steps in one calm view, with nothing to hunt for.',
    url: 'fyntalent.app/dashboard',
    chip: 'Next interview ready',
    markTop: '3vh',
  },
  {
    eyebrow: '02 · AI INTERVIEW ROOM',
    title: 'Talk it through, naturally',
    description:
      'Answer by voice or keyboard. The AI asks follow-ups the way a thoughtful interviewer would.',
    url: 'fyntalent.app/interview/live',
    chip: 'Interview in progress',
    markTop: '89.67vh',
  },
  {
    eyebrow: '03 · QUESTION SET',
    title: 'Questions built around you',
    description:
      'Prompts come from your own experience, so you explain real work instead of reciting answers.',
    url: 'fyntalent.app/interview/questions',
    chip: '4 questions ready',
    markTop: '176.33vh',
  },
  {
    eyebrow: '04 · INTERVIEW RESULTS',
    title: 'Honest, useful feedback',
    description:
      'Get a score and plain-language notes on what landed and what to sharpen next time.',
    url: 'fyntalent.app/dashboard/report',
    chip: 'Feedback ready',
    markTop: '263vh',
  },
  {
    eyebrow: '05 · EMPLOYER DASHBOARD',
    title: 'Employers see the full picture',
    description:
      'Applied and interviewed candidates sit side by side, so hiring teams can move faster.',
    url: 'fyntalent.app/employer/dashboard',
    chip: '48 candidates in pipeline',
    markTop: '349.67vh',
  },
  {
    eyebrow: '06 · CANDIDATE ANALYTICS',
    title: 'Compare on skills, not guesswork',
    description: 'Skill match and side-by-side scores help teams choose with confidence.',
    url: 'fyntalent.app/employer/candidates',
    chip: 'Top skill match: 92%',
    markTop: '436.33vh',
  },
] as const;

const WAVE_BARS = [
  8, 14, 22, 12, 26, 18, 10, 24, 16, 28, 12, 20, 9, 24, 15, 22, 11, 27, 17, 13, 23, 10, 19, 14,
] as const;

const ANALYTICS_BARS = [34, 48, 40, 62, 54, 78, 68, 88, 74, 100] as const;

function scrClass(index: number, active: number) {
  if (index === active) return `${s.scr} ${s.scrOn}`;
  if (index < active) return `${s.scr} ${s.scrPast}`;
  return s.scr;
}

function txtClass(index: number, active: number) {
  if (index === active) return `${s.txt} ${s.txtOn}`;
  if (index < active) return `${s.txt} ${s.txtPast}`;
  return s.txt;
}

export function ProductTour() {
  const tourRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const markRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [active, setActive] = useState(0);

  const measure = useCallback(() => {
    const tour = tourRef.current;
    const pin = pinRef.current;
    if (!tour || !pin) return;
    const travel = tour.offsetHeight - pin.offsetHeight;
    if (travel <= 0) return;
    const progress = Math.min(Math.max(-tour.getBoundingClientRect().top / travel, 0), 0.9999);
    const next = Math.min(TOUR_STEPS.length - 1, Math.floor(progress * TOUR_STEPS.length));
    setActive((prev) => (prev === next ? prev : next));
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  const handleSelectStep = (index: number) => {
    const mark = markRefs.current[index];
    if (!mark) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    mark.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
  };

  const currentStep = TOUR_STEPS[active] ?? TOUR_STEPS[0];

  return (
    <section id="product" tabIndex={-1} className={s.tourSec} aria-label="Product tour">
      <div ref={tourRef} className={s.tour}>
        {TOUR_STEPS.map((step, i) => (
          <div
            key={step.eyebrow}
            ref={(el) => {
              markRefs.current[i] = el;
            }}
            className={s.mark}
            style={{ top: step.markTop }}
          />
        ))}

        <div ref={pinRef} className={s.pin}>
          <div className={s.tourBox}>
            <div className={s.tourBg} aria-hidden="true">
              <i className={s.glowOne} />
              <i className={s.glowTwo} />
              <div className={s.grid} />
            </div>

            <div className={s.row}>
              {/* Left column: explanatory narrative + progress rail */}
            <div className={s.left}>
              {TOUR_STEPS.map((step, i) => (
                <div key={step.eyebrow} className={txtClass(i, active)} aria-hidden={i !== active}>
                  <small>{step.eyebrow}</small>
                  <h3>{step.title}</h3>
                  <p>{step.description}</p>
                </div>
              ))}

              <div className={s.rail}>
                <span className={s.railCt}>0{active + 1} / 06</span>
                <div className={s.dots}>
                  {TOUR_STEPS.map((step, i) => (
                    <button
                      key={step.eyebrow}
                      type="button"
                      className={i === active ? s.dotOn : undefined}
                      aria-label={`Show screen ${i + 1}`}
                      aria-pressed={i === active}
                      onClick={() => handleSelectStep(i)}
                    >
                      <span />
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Right column: framed preview window & active screen */}
            <div className={s.col}>
              <div className={s.glow} aria-hidden="true" />
              <div className={s.win}>
                <div className={s.bar}>
                  <i style={{ background: '#FF6B6B' }} />
                  <i style={{ background: '#FFC857' }} />
                  <i style={{ background: '#4ADE80' }} />
                  <div className={s.barUrl}>{currentStep.url}</div>
                  <span style={{ width: 46 }} />
                </div>

                <div className={s.screens}>
                  {/* 1 Candidate dashboard */}
                  <div className={scrClass(0, active)} aria-hidden={active !== 0}>
                    <div className={s.side}>
                      <div className={s.sideBrand}>
                        <i />
                        FynTalent
                      </div>
                      <span className={`${s.navItem} ${s.navAct}`}>Overview</span>
                      <span className={s.navItem}>Interviews</span>
                      <span className={s.navItem}>Resume</span>
                      <span className={s.navItem}>Feedback</span>
                    </div>
                    <div className={s.main}>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                        }}
                      >
                        <div>
                          <div className={s.h}>Welcome back, Alex</div>
                          <div className={s.sub}>Sample candidate</div>
                        </div>
                        <span className={s.avatar}>AM</span>
                      </div>
                      <div className={s.stats}>
                        <div className={s.stat}>
                          <small>Interviews</small>
                          <b>3</b>
                        </div>
                        <div className={s.stat}>
                          <small>Avg. score</small>
                          <b className={s.c}>82</b>
                        </div>
                        <div className={s.stat}>
                          <small>Profile</small>
                          <b>94%</b>
                        </div>
                      </div>
                      <div className={s.panel}>
                        <div className={s.cap2}>INTERVIEW PROGRESS</div>
                        <div className={s.m}>
                          <div>
                            <span>Frontend Engineer</span>
                          </div>
                          <span className={s.track}>
                            <span style={{ width: '84%' }} />
                          </span>
                        </div>
                        <div className={s.m}>
                          <div>
                            <span>Product Engineer</span>
                          </div>
                          <span className={s.track}>
                            <span style={{ width: '64%' }} />
                          </span>
                        </div>
                        <div className={s.m}>
                          <div>
                            <span>Platform Lead</span>
                          </div>
                          <span className={s.track}>
                            <span style={{ width: '30%' }} />
                          </span>
                        </div>
                      </div>
                      <div className={s.next}>
                        <span>Next: Product Engineer · Ready now</span>
                        <span>Start</span>
                      </div>
                    </div>
                  </div>

                  {/* 2 AI interview room */}
                  <div className={scrClass(1, active)} aria-hidden={active !== 1}>
                    <div
                      style={{
                        flex: '1 1 52%',
                        minWidth: 0,
                        position: 'relative',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 16,
                        background: 'radial-gradient(circle at 50% 42%,#21489F,#0B1B48 72%)',
                        borderRight: '1px solid #24407F',
                      }}
                    >
                      <span
                        style={{
                          position: 'absolute',
                          top: 14,
                          left: 14,
                          fontSize: 11,
                          fontWeight: 600,
                          letterSpacing: '0.08em',
                          background: '#0A1840',
                          border: '1px solid #2A4688',
                          padding: '4px 10px',
                          borderRadius: 999,
                          color: '#fff',
                        }}
                      >
                        ● AI INTERVIEWER
                      </span>
                      <svg width="176" height="176" viewBox="0 0 170 170" aria-hidden="true">
                        <defs>
                          <radialGradient id="tour_orbG" cx="38%" cy="32%" r="75%">
                            <stop offset="0" stopColor="#CFE0FF" />
                            <stop offset=".45" stopColor="#5B86FF" />
                            <stop offset="1" stopColor="#1A2F9E" />
                          </radialGradient>
                        </defs>
                        <circle
                          cx="85"
                          cy="85"
                          r="82"
                          fill="none"
                          stroke="#6EA0FF"
                          strokeOpacity=".22"
                        />
                        <circle
                          cx="85"
                          cy="85"
                          r="68"
                          fill="none"
                          stroke="#6EA0FF"
                          strokeOpacity=".4"
                        />
                        <circle cx="85" cy="85" r="52" fill="url(#tour_orbG)" />
                        <ellipse
                          cx="70"
                          cy="66"
                          rx="16"
                          ry="9"
                          fill="#fff"
                          fillOpacity=".35"
                          transform="rotate(-28 70 66)"
                        />
                      </svg>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 3, height: 32 }}>
                        {WAVE_BARS.map((height, idx) => (
                          <span
                            key={idx}
                            style={{
                              width: 3,
                              borderRadius: 2,
                              background: '#8DB0FF',
                              height,
                            }}
                          />
                        ))}
                      </div>
                    </div>
                    <div
                      style={{
                        flex: '1 1 48%',
                        minWidth: 0,
                        padding: 18,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 12,
                      }}
                    >
                      <div
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          letterSpacing: '0.1em',
                          color: '#8DB0FF',
                        }}
                      >
                        TRANSCRIPT
                      </div>
                      <div style={{ fontSize: 13, lineHeight: 1.5, color: '#E3EBFF' }}>
                        Tell me about a time you had to simplify a complex system.
                      </div>
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 12,
                          background: '#2A55D6',
                          fontSize: 13,
                          lineHeight: 1.5,
                          alignSelf: 'flex-end',
                          maxWidth: '92%',
                          color: '#fff',
                        }}
                      >
                        I rebuilt our onboarding flow so teams could ship in a day…
                      </div>
                      <div
                        style={{
                          marginTop: 'auto',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          padding: '10px 12px',
                          borderRadius: 12,
                          background: '#11286A',
                          border: '1px solid #2A4688',
                        }}
                      >
                        <span
                          style={{
                            width: 26,
                            height: 26,
                            borderRadius: '50%',
                            background: '#3D6BFF',
                            flex: 'none',
                          }}
                        />
                        <span
                          style={{
                            flex: 1,
                            height: 4,
                            borderRadius: 2,
                            background: '#6EA0FF',
                          }}
                        />
                        <span
                          style={{
                            fontSize: 12,
                            color: '#C3D1F2',
                            fontFamily: 'ui-monospace,Menlo,monospace',
                          }}
                        >
                          02:41
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 3 Question set */}
                  <div
                    className={scrClass(2, active)}
                    aria-hidden={active !== 2}
                    style={{ flexDirection: 'column', padding: 22, gap: 14 }}
                  >
                    <div>
                      <div className={s.h}>Question set</div>
                      <div className={s.sub}>Built from your resume · Sample</div>
                    </div>
                    <div className={`${s.q} ${s.qAct}`}>
                      Leading the platform migration<span>Behavioural</span>
                    </div>
                    <div className={s.q}>
                      Explaining technical trade-offs<span>Technical</span>
                    </div>
                    <div className={s.q}>
                      Mentoring junior engineers<span>Leadership</span>
                    </div>
                    <div className={s.q}>
                      Scaling the checkout API<span>System design</span>
                    </div>
                    <div className={s.sub} style={{ marginTop: 'auto' }}>
                      Each question maps to a skill you can practise.
                    </div>
                  </div>

                  {/* 4 Interview results */}
                  <div className={scrClass(3, active)} aria-hidden={active !== 3}>
                    <div className={s.side}>
                      <div className={s.sideBrand}>
                        <i />
                        FynTalent
                      </div>
                      <span className={s.navItem}>Overview</span>
                      <span className={s.navItem}>Interviews</span>
                      <span className={`${s.navItem} ${s.navAct}`}>Results</span>
                      <span className={s.navItem}>Feedback</span>
                    </div>
                    <div className={s.main} style={{ gap: 16 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                        <svg width="80" height="80" viewBox="0 0 84 84" aria-hidden="true">
                          <defs>
                            <linearGradient id="tour_ringG" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0" stopColor="#4F7DFF" />
                              <stop offset="1" stopColor="#4FD1E8" />
                            </linearGradient>
                          </defs>
                          <circle
                            cx="42"
                            cy="42"
                            r="34"
                            fill="none"
                            stroke="#24407F"
                            strokeWidth="8"
                          />
                          <circle
                            cx="42"
                            cy="42"
                            r="34"
                            fill="none"
                            stroke="url(#tour_ringG)"
                            strokeWidth="8"
                            strokeLinecap="round"
                            strokeDasharray="177.3 213.6"
                            transform="rotate(-90 42 42)"
                          />
                          <text
                            x="42"
                            y="49"
                            textAnchor="middle"
                            fontSize="22"
                            fontWeight="700"
                            fill="#fff"
                            fontFamily="Inter,system-ui,sans-serif"
                          >
                            83
                          </text>
                        </svg>
                        <div>
                          <div className={s.h}>Overall result</div>
                          <div className={s.sub}>Sample score · Strong communicator</div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                        <div className={s.m}>
                          <div>
                            <span>Communication</span>
                            <b>88</b>
                          </div>
                          <span className={s.track}>
                            <span style={{ width: '88%' }} />
                          </span>
                        </div>
                        <div className={s.m}>
                          <div>
                            <span>Technical depth</span>
                            <b>79</b>
                          </div>
                          <span className={s.track}>
                            <span style={{ width: '79%' }} />
                          </span>
                        </div>
                        <div className={s.m}>
                          <div>
                            <span>Problem solving</span>
                            <b>84</b>
                          </div>
                          <span className={s.track}>
                            <span style={{ width: '84%' }} />
                          </span>
                        </div>
                        <div className={s.m}>
                          <div>
                            <span>Collaboration</span>
                            <b>76</b>
                          </div>
                          <span className={s.track}>
                            <span style={{ width: '76%' }} />
                          </span>
                        </div>
                      </div>
                      <div
                        style={{
                          padding: '11px 13px',
                          borderRadius: 12,
                          background: '#11286A',
                          border: '1px solid #2A4688',
                          fontSize: 12,
                          lineHeight: 1.5,
                          color: '#E3EBFF',
                        }}
                      >
                        <b style={{ color: '#4FD1E8', fontWeight: 600 }}>Feedback</b> · Lead with the
                        outcome, then the reasoning. Your examples are strong.
                      </div>
                    </div>
                  </div>

                  {/* 5 Employer dashboard */}
                  <div
                    className={scrClass(4, active)}
                    aria-hidden={active !== 4}
                    style={{ flexDirection: 'column', padding: 20, gap: 14 }}
                  >
                    <div className={s.h}>Hiring overview · Sample</div>
                    <div className={s.stats}>
                      <div className={s.stat}>
                        <small>Open roles</small>
                        <b>6</b>
                      </div>
                      <div className={s.stat}>
                        <small>In pipeline</small>
                        <b>48</b>
                      </div>
                      <div className={s.stat}>
                        <small>Interviewed</small>
                        <b className={s.c}>31</b>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 12, flex: 1, minHeight: 0 }}>
                      <div className={s.panel} style={{ flex: 1, minWidth: 0, gap: 13 }}>
                        <div className={s.cap2}>APPLIED</div>
                        <div className={s.person}>
                          <i style={{ background: 'linear-gradient(135deg,#4F7DFF,#4FD1E8)' }} />
                          <span className={s.personTrack}>
                            <span style={{ width: '90%', background: '#6EA0FF' }} />
                          </span>
                          <b>90</b>
                        </div>
                        <div className={s.person}>
                          <i style={{ background: 'linear-gradient(135deg,#FF8FB1,#FFB86B)' }} />
                          <span className={s.personTrack}>
                            <span style={{ width: '84%', background: '#6EA0FF' }} />
                          </span>
                          <b>84</b>
                        </div>
                        <div className={s.person}>
                          <i style={{ background: 'linear-gradient(135deg,#7C6CFF,#B38BFF)' }} />
                          <span className={s.personTrack}>
                            <span style={{ width: '78%', background: '#6EA0FF' }} />
                          </span>
                          <b>78</b>
                        </div>
                        <div className={s.person}>
                          <i style={{ background: 'linear-gradient(135deg,#34D399,#4FD1E8)' }} />
                          <span className={s.personTrack}>
                            <span style={{ width: '72%', background: '#6EA0FF' }} />
                          </span>
                          <b>72</b>
                        </div>
                      </div>
                      <div className={s.panel} style={{ flex: 1, minWidth: 0, gap: 13 }}>
                        <div className={s.cap2}>INTERVIEWS</div>
                        <div className={s.person}>
                          <i style={{ background: 'linear-gradient(135deg,#FF8FB1,#FFB86B)' }} />
                          <span className={s.personTrack}>
                            <span style={{ width: '87%', background: '#4FD1E8' }} />
                          </span>
                          <b>87</b>
                        </div>
                        <div className={s.person}>
                          <i style={{ background: 'linear-gradient(135deg,#7C6CFF,#B38BFF)' }} />
                          <span className={s.personTrack}>
                            <span style={{ width: '81%', background: '#4FD1E8' }} />
                          </span>
                          <b>81</b>
                        </div>
                        <div className={s.person}>
                          <i style={{ background: 'linear-gradient(135deg,#34D399,#4FD1E8)' }} />
                          <span className={s.personTrack}>
                            <span style={{ width: '75%', background: '#4FD1E8' }} />
                          </span>
                          <b>75</b>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 6 Candidate analytics */}
                  <div className={scrClass(5, active)} aria-hidden={active !== 5}>
                    <div className={s.side}>
                      <div className={s.sideBrand}>
                        <i />
                        FynTalent
                      </div>
                      <span className={s.navItem}>Pipeline</span>
                      <span className={s.navItem}>Candidates</span>
                      <span className={`${s.navItem} ${s.navAct}`}>Analytics</span>
                      <span className={s.navItem}>Reports</span>
                    </div>
                    <div className={s.main}>
                      <div className={s.h}>Candidate analytics · Sample</div>
                      <div className={s.bars}>
                        {ANALYTICS_BARS.map((height, idx) => (
                          <span key={idx} style={{ height }} />
                        ))}
                      </div>
                      <div style={{ display: 'flex', gap: 12 }}>
                        <div className={s.panel} style={{ flex: 1, minWidth: 0 }}>
                          <div className={s.cap2}>SKILL MATCH</div>
                          <div className={s.m}>
                            <div>
                              <span>React</span>
                              <b>92%</b>
                            </div>
                            <span className={s.track}>
                              <span style={{ width: '92%' }} />
                            </span>
                          </div>
                          <div className={s.m}>
                            <div>
                              <span>Systems</span>
                              <b>78%</b>
                            </div>
                            <span className={s.track}>
                              <span style={{ width: '78%' }} />
                            </span>
                          </div>
                        </div>
                        <div className={s.panel} style={{ flex: 1, minWidth: 0, gap: 10 }}>
                          <div className={s.cap2}>COMPARE</div>
                          <div className={s.m}>
                            <div style={{ margin: 0 }}>
                              <span>A. Rivera</span>
                              <b>88</b>
                            </div>
                          </div>
                          <div className={s.m}>
                            <div style={{ margin: 0 }}>
                              <span>J. Chen</span>
                              <b>81</b>
                            </div>
                          </div>
                          <div className={s.m}>
                            <div style={{ margin: 0 }}>
                              <span>M. Okafor</span>
                              <b>79</b>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className={s.chip}>
                <i>
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#fff"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                </i>
                <span>{currentStep.chip}</span>
              </div>
            </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
