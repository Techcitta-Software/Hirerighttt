import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import s from './FeaturesDeck.module.css'

type FeatureDeckCard = {
  n: string
  title: string
  desc: string
  chips: readonly string[]
  bg: string
  renderVisual: () => ReactNode
}

function clamp(v: number, a: number, b: number) {
  return Math.min(b, Math.max(a, v))
}

function buildWaveBars(n: number, max: number, min: number) {
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1)
    const env = Math.sin(t * Math.PI)
    const wob = Math.abs(Math.sin(i * 1.7) * 0.6 + Math.sin(i * 0.63) * 0.4)
    return {
      h: Math.round(min + (max - min) * env * (0.25 + 0.75 * wob)),
      o: Number((0.45 + 0.55 * env).toFixed(2)),
    }
  })
}

const DECK_CARDS: readonly FeatureDeckCard[] = [
  {
    n: '01',
    title: 'AI-Powered Interviews',
    desc: 'A voice-first interviewer that holds a natural, adaptive conversation — listening, probing and following up like a thoughtful human panel.',
    chips: ['Voice-first', 'Adaptive', 'Follow-ups'],
    bg: 'linear-gradient(135deg,#2f5df0,#122a8f)',
    renderVisual: () => <Card01Visual />,
  },
  {
    n: '02',
    title: 'Resume Intelligence',
    desc: 'Skills, impact and career trajectory extracted and understood in context.',
    chips: ['Skills', 'Impact', 'Trajectory'],
    bg: 'linear-gradient(135deg,#3a4fe8,#1a2a94)',
    renderVisual: () => (
      <svg aria-hidden="true" viewBox="0 0 520 480" preserveAspectRatio="xMidYMid meet" fill="none" className={s.visSvg}>
        <defs>
          <linearGradient id="feat_s2" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#7fe0ff" stopOpacity="0" />
            <stop offset=".5" stopColor="#7fe0ff" stopOpacity=".55" />
            <stop offset="1" stopColor="#7fe0ff" stopOpacity="0" />
          </linearGradient>
          <clipPath id="feat_cp1">
            <circle cx="100" cy="120" r="30" />
          </clipPath>
        </defs>
        <circle cx="461" cy="454" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="63" cy="204" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="434" cy="362" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="330" cy="128" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="317" cy="368" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="346" cy="221" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="210" cy="298" r="1.4" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="157" cy="38" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="258" cy="183" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="476" cy="289" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="110" cy="140" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="110" cy="186" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="281" cy="281" r="1.4" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="365" cy="306" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="427" cy="232" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="484" cy="410" r="1.4" fill="#cfe8ff" fillOpacity="0.7" />
        <rect x="50" y="60" width="230" height="350" rx="18" fill="#fff" fillOpacity=".13" stroke="#bed4ff" strokeOpacity=".5" />
        <g clipPath="url(#feat_cp1)">
          <circle cx="100" cy="120" r="30" fill="#6aa8ff" />
          <circle cx="100" cy="114.6" r="10.2" fill="#fff" fillOpacity=".9" />
          <ellipse cx="100" cy="143.4" rx="18.6" ry="15" fill="#fff" fillOpacity=".9" />
        </g>
        <rect x="146" y="102" width="100" height="9" rx="4.5" fill="#fff" fillOpacity=".85" />
        <rect x="146" y="124" width="70" height="7" rx="3.5" fill="#fff" fillOpacity=".45" />
        <rect x="72" y="176" width="190" height="7" rx="3.5" fill="#fff" fillOpacity="0.55" />
        <rect x="72" y="202" width="170" height="7" rx="3.5" fill="#fff" fillOpacity="0.45" />
        <rect x="72" y="228" width="184" height="7" rx="3.5" fill="#fff" fillOpacity="0.45" />
        <rect x="72" y="254" width="120" height="7" rx="3.5" fill="#fff" fillOpacity="0.35" />
        <rect x="72" y="280" width="176" height="7" rx="3.5" fill="#fff" fillOpacity="0.45" />
        <rect x="72" y="306" width="150" height="7" rx="3.5" fill="#fff" fillOpacity="0.35" />
        <rect x="72" y="332" width="184" height="7" rx="3.5" fill="#fff" fillOpacity="0.35" />
        <rect x="72" y="358" width="100" height="7" rx="3.5" fill="#fff" fillOpacity="0.3" />
        <rect x="40" y="230" width="250" height="60" fill="url(#feat_s2)">
          <animate attributeName="y" values="70;350;70" dur="5s" repeatCount="indefinite" />
        </rect>
        <path d="M280 118 C 320 118, 320 118, 350 118" stroke="#7fd0ff" strokeOpacity=".7" strokeDasharray="4 5" />
        <circle cx="280" cy="118" r="4" fill="#7fd0ff" />
        <rect x="350" y="100" width="140" height="38" rx="19" fill="#0d2a8f" stroke="#7fd0ff" />
        <circle cx="372" cy="119" r="5" fill="#7fd0ff" />
        <text x="386" y="124" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="14" fill="#eaf6ff" textAnchor="start">
          Python
        </text>
        <path d="M280 208 C 320 208, 320 208, 350 208" stroke="#a6b8ff" strokeOpacity=".7" strokeDasharray="4 5" />
        <circle cx="280" cy="208" r="4" fill="#a6b8ff" />
        <rect x="350" y="190" width="140" height="38" rx="19" fill="#0d2a8f" stroke="#a6b8ff" />
        <circle cx="372" cy="209" r="5" fill="#a6b8ff" />
        <text x="386" y="214" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="14" fill="#eaf6ff" textAnchor="start">
          Leadership
        </text>
        <path d="M280 298 C 320 298, 320 298, 350 298" stroke="#8fe6d6" strokeOpacity=".7" strokeDasharray="4 5" />
        <circle cx="280" cy="298" r="4" fill="#8fe6d6" />
        <rect x="350" y="280" width="140" height="38" rx="19" fill="#0d2a8f" stroke="#8fe6d6" />
        <circle cx="372" cy="299" r="5" fill="#8fe6d6" />
        <text x="386" y="304" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="14" fill="#eaf6ff" textAnchor="start">
          Impact
        </text>
        <path d="M280 388 C 320 388, 320 388, 350 388" stroke="#f2c8ff" strokeOpacity=".7" strokeDasharray="4 5" />
        <circle cx="280" cy="388" r="4" fill="#f2c8ff" />
        <rect x="350" y="370" width="140" height="38" rx="19" fill="#0d2a8f" stroke="#f2c8ff" />
        <circle cx="372" cy="389" r="5" fill="#f2c8ff" />
        <text x="386" y="394" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="14" fill="#eaf6ff" textAnchor="start">
          Growth
        </text>
      </svg>
    ),
  },
  {
    n: '03',
    title: 'Personalized Questions',
    desc: 'No two interviews are the same. Questions are generated from the person in front of it.',
    chips: ['Generated live', 'Role-aware'],
    bg: 'linear-gradient(135deg,#4a45e0,#1f2a92)',
    renderVisual: () => (
      <svg aria-hidden="true" viewBox="0 0 520 480" preserveAspectRatio="xMidYMid meet" fill="none" className={s.visSvg}>
        <defs>
          <radialGradient id="feat_h3">
            <stop offset="0" stopColor="#8fa4ff" stopOpacity=".5" />
            <stop offset="1" stopColor="#8fa4ff" stopOpacity="0" />
          </radialGradient>
          <clipPath id="feat_cp2">
            <circle cx="260" cy="250" r="40" />
          </clipPath>
        </defs>
        <circle cx="141" cy="323" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="209" cy="329" r="1.4" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="317" cy="53" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="485" cy="448" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="302" cy="139" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="260" cy="296" r="1.8" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="223" cy="347" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="345" cy="97" r="1.8" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="399" cy="27" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="101" cy="408" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="174" cy="419" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="262" cy="324" r="1.8" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="385" cy="423" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="392" cy="430" r="1.8" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="499" cy="88" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="38" cy="89" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="260" cy="250" r="170" fill="url(#feat_h3)" className={s.pulse} />
        <path d="M260 250 C 200 200, 170 130, 120 100" stroke="#a9d6ff" strokeOpacity=".7" strokeDasharray="5 6" />
        <path d="M260 250 C 300 220, 280 190, 270 168" stroke="#a9d6ff" strokeOpacity=".7" strokeDasharray="5 6" />
        <path d="M260 250 C 230 320, 200 360, 190 392" stroke="#a9d6ff" strokeOpacity=".7" strokeDasharray="5 6" />
        <circle cx="260" cy="250" r="64" stroke="#9fd0ff" strokeOpacity=".4" />
        <circle cx="260" cy="250" r="50" fill="#1a2fa8" stroke="#bfe0ff" />
        <g clipPath="url(#feat_cp2)">
          <circle cx="260" cy="250" r="40" fill="#7fa0ff" />
          <circle cx="260" cy="242.8" r="13.6" fill="#fff" fillOpacity=".9" />
          <ellipse cx="260" cy="281.2" rx="24.8" ry="20" fill="#fff" fillOpacity=".9" />
        </g>
        <rect x="18" y="56" width="226" height="52" rx="16" fill="#fff" fillOpacity=".24" stroke="#bfe0ff" />
        <text x="36" y="88" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="15" fill="#eaf2ff" textAnchor="start">
          Why event sourcing?
        </text>
        <rect x="270" y="140" width="232" height="52" rx="16" fill="#fff" fillOpacity=".13" stroke="#bed4ff" strokeOpacity=".5" />
        <text x="288" y="172" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="14" fill="#dbe8ff" textAnchor="start">
          Tell me about a failed launch.
        </text>
        <rect x="60" y="392" width="250" height="52" rx="16" fill="#fff" fillOpacity=".13" stroke="#bed4ff" strokeOpacity=".5" />
        <text x="78" y="424" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="14" fill="#dbe8ff" textAnchor="start">
          How did you scale the queue?
        </text>
        <circle cx="120" cy="100" r="5" fill="#bfeaff" />
        <circle cx="270" cy="168" r="5" fill="#bfeaff" />
        <circle cx="190" cy="392" r="5" fill="#bfeaff" />
      </svg>
    ),
  },
  {
    n: '04',
    title: 'Real-Time Voice Conversations',
    desc: 'Speak naturally and get natural responses, with live transcription alongside.',
    chips: ['Natural speech', 'Live transcript'],
    bg: 'linear-gradient(135deg,#2a6af0,#14338f)',
    renderVisual: () => (
      <svg aria-hidden="true" viewBox="0 0 520 480" preserveAspectRatio="xMidYMid meet" fill="none" className={s.visSvg}>
        <defs>
          <radialGradient id="feat_h4">
            <stop offset="0" stopColor="#7fd0ff" stopOpacity=".5" />
            <stop offset="1" stopColor="#7fd0ff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="feat_m4" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#7cc0ff" />
            <stop offset="1" stopColor="#2f5df0" />
          </linearGradient>
        </defs>
        <circle cx="140" cy="175" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="222" cy="265" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="54" cy="30" r="1.4" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="489" cy="168" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="286" cy="294" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="419" cy="108" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="129" cy="33" r="1.8" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="429" cy="159" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="178" cy="168" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="457" cy="454" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="452" cy="330" r="1.4" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="218" cy="279" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="146" cy="262" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="498" cy="438" r="1.8" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="23" cy="169" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="471" cy="179" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="260" cy="130" r="150" fill="url(#feat_h4)" className={s.pulse} />
        <circle cx="260" cy="120" r="76" stroke="#a0d7ff" strokeOpacity=".4" />
        <circle cx="260" cy="120" r="58" stroke="#a0d7ff" strokeOpacity=".7" fill="#7ac0ff" fillOpacity=".12" />
        <circle cx="260" cy="120" r="40" fill="url(#feat_m4)" />
        <g transform="translate(260 120)" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <rect x="-6" y="-17" width="12" height="22" rx="6" />
          <path d="M-14 -1a14 14 0 0 0 28 0M0 13v7" />
        </g>
        <rect x="40" y="228" width="440" height="190" rx="20" fill="#fff" fillOpacity=".13" stroke="#bed4ff" strokeOpacity=".5" />
        <circle cx="68" cy="256" r="5" fill="#ff8f9a" />
        <text x="82" y="260" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="11" fill="#bcd3ff" textAnchor="start" letterSpacing="2">
          LIVE TRANSCRIPT
        </text>
        <text x="64" y="300" fontFamily="Nunito,sans-serif" fontWeight="600" fontSize="16" fill="#f0f6ff" textAnchor="start">
          So I started by mapping where the queue
        </text>
        <text x="64" y="328" fontFamily="Nunito,sans-serif" fontWeight="600" fontSize="16" fill="#f0f6ff" textAnchor="start">
          was backing up, then split the workers
        </text>
        <text x="64" y="356" fontFamily="Nunito,sans-serif" fontWeight="600" fontSize="16" fill="#f0f6ff" textAnchor="start">
          by priority
        </text>
        <rect x="154" y="342" width="2" height="18" fill="#7fe0ff">
          <animate attributeName="opacity" values="1;0;1" dur="1s" repeatCount="indefinite" />
        </rect>
        <rect x="64" y="378" width="392" height="6" rx="3" fill="#fff" fillOpacity=".14" />
        <rect x="64" y="378" width="270" height="6" rx="3" fill="#7fd0ff" fillOpacity=".8" />
      </svg>
    ),
  },
  {
    n: '05',
    title: 'Intelligent Answer Evaluation',
    desc: 'Each answer is assessed against transparent criteria, with the reasoning attached.',
    chips: ['Transparent rubric', 'Reasoning attached'],
    bg: 'linear-gradient(135deg,#2563eb,#17318f)',
    renderVisual: () => (
      <svg aria-hidden="true" viewBox="0 0 520 480" preserveAspectRatio="xMidYMid meet" fill="none" className={s.visSvg}>
        <defs>
          <linearGradient id="feat_g5" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#4aa8ff" />
            <stop offset="1" stopColor="#b4f2ff" />
          </linearGradient>
        </defs>
        <circle cx="338" cy="150" r="1.8" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="427" cy="373" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="492" cy="291" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="417" cy="147" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="481" cy="100" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="260" cy="146" r="1.4" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="72" cy="313" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="394" cy="130" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="113" cy="412" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="410" cy="428" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="336" cy="336" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="87" cy="20" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="416" cy="130" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="168" cy="180" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="468" cy="367" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="113" cy="373" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <rect x="40" y="52" width="440" height="250" rx="22" fill="#fff" fillOpacity=".13" stroke="#bed4ff" strokeOpacity=".5" />
        <circle cx="140" cy="178" r="52" stroke="#fff" strokeOpacity=".18" strokeWidth="12" />
        <circle
          cx="140"
          cy="178"
          r="52"
          stroke="url(#feat_g5)"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray="281 327"
          transform="rotate(-90 140 178)"
        />
        <text x="140" y="188" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="34" fill="#fff" textAnchor="middle">
          86
        </text>
        <text x="140" y="250" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="12" fill="#bcd3ff" textAnchor="middle">
          Overall
        </text>
        <text x="232" y="108" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="14" fill="#eaf2ff" textAnchor="start">
          Clarity
        </text>
        <text x="450" y="108" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="13" fill="#a8e8ff" textAnchor="end">
          86
        </text>
        <rect x="232" y="118" width="218" height="8" rx="4" fill="#fff" fillOpacity=".18" />
        <rect x="232" y="118" width="187" height="8" rx="4" fill="url(#feat_g5)" />
        <text x="232" y="162" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="14" fill="#eaf2ff" textAnchor="start">
          Depth
        </text>
        <text x="450" y="162" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="13" fill="#a8e8ff" textAnchor="end">
          74
        </text>
        <rect x="232" y="172" width="218" height="8" rx="4" fill="#fff" fillOpacity=".18" />
        <rect x="232" y="172" width="161" height="8" rx="4" fill="url(#feat_g5)" />
        <text x="232" y="216" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="14" fill="#eaf2ff" textAnchor="start">
          Relevance
        </text>
        <text x="450" y="216" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="13" fill="#a8e8ff" textAnchor="end">
          92
        </text>
        <rect x="232" y="226" width="218" height="8" rx="4" fill="#fff" fillOpacity=".18" />
        <rect x="232" y="226" width="201" height="8" rx="4" fill="url(#feat_g5)" />
        <rect x="40" y="322" width="440" height="110" rx="20" fill="#fff" fillOpacity=".13" stroke="#bed4ff" strokeOpacity=".5" />
        <circle cx="76" cy="358" r="14" fill="#3fa7ff" />
        <path d="M69 358l5 5 9-10" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        <text x="102" y="363" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="15" fill="#eaf2ff" textAnchor="start">
          Reasoning attached
        </text>
        <rect x="66" y="388" width="360" height="7" rx="3.5" fill="#fff" fillOpacity=".4" />
        <rect x="66" y="406" width="270" height="7" rx="3.5" fill="#fff" fillOpacity=".28" />
      </svg>
    ),
  },
  {
    n: '06',
    title: 'Interview Performance Analytics',
    desc: 'See strengths and growth areas across communication, depth and relevance.',
    chips: ['Strengths', 'Growth areas'],
    bg: 'linear-gradient(135deg,#1f7ae6,#12388f)',
    renderVisual: () => (
      <svg aria-hidden="true" viewBox="0 0 520 480" preserveAspectRatio="xMidYMid meet" fill="none" className={s.visSvg}>
        <defs>
          <linearGradient id="feat_a6" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#7fe0ff" stopOpacity=".5" />
            <stop offset="1" stopColor="#7fe0ff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <circle cx="426" cy="313" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="410" cy="153" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="94" cy="359" r="1.8" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="408" cy="396" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="414" cy="31" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="430" cy="121" r="1.8" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="486" cy="295" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="68" cy="118" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="378" cy="432" r="1.8" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="359" cy="431" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="65" cy="452" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="67" cy="205" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="247" cy="378" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="378" cy="345" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="43" cy="321" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="487" cy="204" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <g transform="translate(130 8) scale(1.1)">
          <polygon points="110,14 196,76 163,176 57,176 24,76" stroke="#a8c8ff" strokeOpacity=".45" />
          <polygon points="110,44 168,86 146,154 74,154 52,86" stroke="#a8c8ff" strokeOpacity=".5" />
          <polygon points="110,74 140,96 129,132 91,132 80,96" stroke="#a8c8ff" strokeOpacity=".6" />
          <g stroke="#a8c8ff" strokeOpacity=".3">
            <path d="M110 104V14M110 104L196 76M110 104L163 176M110 104L57 176M110 104L24 76" />
          </g>
          <polygon points="110,30 180,82 150,164 70,150 44,88" fill="#5fc2ff" fillOpacity=".3" stroke="#9fe6ff" strokeWidth="1.6" />
          <g fill="#fff">
            <circle cx="110" cy="30" r="4.5" />
            <circle cx="180" cy="82" r="4.5" />
            <circle cx="150" cy="164" r="4.5" />
            <circle cx="70" cy="150" r="4.5" />
            <circle cx="44" cy="88" r="4.5" />
          </g>
        </g>
        <text x="260" y="26" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="12" fill="#d6e6ff" textAnchor="middle">
          Communication
        </text>
        <text x="440" y="118" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="12" fill="#d6e6ff" textAnchor="start">
          Depth
        </text>
        <text x="60" y="118" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="12" fill="#d6e6ff" textAnchor="start">
          Relevance
        </text>
        <rect x="40" y="276" width="440" height="160" rx="20" fill="#fff" fillOpacity=".13" stroke="#bed4ff" strokeOpacity=".5" />
        <text x="62" y="308" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="14" fill="#eaf2ff" textAnchor="start">
          Growth across sessions
        </text>
        <path
          d="M62 410 C 120 400, 150 380, 200 372 S 290 346, 340 336 S 420 312, 456 318 L456 420 L62 420Z"
          fill="url(#feat_a6)"
        />
        <path
          d="M62 410 C 120 400, 150 380, 200 372 S 290 346, 340 336 S 420 312, 456 318"
          stroke="#9fe6ff"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <circle cx="200" cy="372" r="5" fill="#fff" />
        <circle cx="340" cy="336" r="5" fill="#fff" />
        <circle cx="456" cy="318" r="6" fill="#fff" stroke="#3fa7ff" strokeWidth="3" />
      </svg>
    ),
  },
  {
    n: '07',
    title: 'Recruiter Dashboard',
    desc: 'A single command view of every role, interview and signal.',
    chips: ['Every role', 'Every interview', 'One view'],
    bg: 'linear-gradient(135deg,#1c8ad8,#0f3c8c)',
    renderVisual: () => (
      <svg aria-hidden="true" viewBox="0 0 520 480" preserveAspectRatio="xMidYMid meet" fill="none" className={s.visSvg}>
        <defs>
          <clipPath id="feat_cp3">
            <circle cx="146" cy="317" r="11" />
          </clipPath>
          <clipPath id="feat_cp4">
            <circle cx="146" cy="359" r="11" />
          </clipPath>
          <clipPath id="feat_cp5">
            <circle cx="146" cy="401" r="11" />
          </clipPath>
        </defs>
        <circle cx="185" cy="97" r="1.4" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="44" cy="57" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="207" cy="318" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="129" cy="39" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="234" cy="55" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="302" cy="237" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="83" cy="134" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="318" cy="51" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="223" cy="45" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="305" cy="459" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="234" cy="93" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="312" cy="177" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="112" cy="72" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="347" cy="116" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="300" cy="384" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="50" cy="336" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <rect x="28" y="48" width="464" height="388" rx="20" fill="#fff" fillOpacity=".13" stroke="#bed4ff" strokeOpacity=".5" />
        <path d="M28 92h464" stroke="#bed4ff" strokeOpacity=".3" />
        <circle cx="52" cy="70" r="5" fill="#ff8f9a" />
        <circle cx="70" cy="70" r="5" fill="#ffd27f" />
        <circle cx="88" cy="70" r="5" fill="#8fe6d6" />
        <rect x="40" y="106" width="72" height="318" rx="12" fill="#fff" fillOpacity=".07" />
        <rect x="52" y="124" width="48" height="8" rx="4" fill="#fff" fillOpacity="0.7" />
        <rect x="52" y="158" width="40" height="8" rx="4" fill="#fff" fillOpacity="0.3" />
        <rect x="52" y="192" width="48" height="8" rx="4" fill="#fff" fillOpacity="0.3" />
        <rect x="52" y="226" width="36" height="8" rx="4" fill="#fff" fillOpacity="0.3" />
        <rect x="52" y="260" width="44" height="8" rx="4" fill="#fff" fillOpacity="0.3" />
        <rect x="126" y="106" width="114" height="62" rx="12" fill="#fff" fillOpacity=".12" stroke="#bed4ff" strokeOpacity=".35" />
        <text x="138" y="128" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="11" fill="#c4d6ff" textAnchor="start">
          Open roles
        </text>
        <text x="138" y="155" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="18" fill="#eaf2ff" textAnchor="start">
          Active
        </text>
        <rect x="250" y="106" width="114" height="62" rx="12" fill="#fff" fillOpacity=".12" stroke="#bed4ff" strokeOpacity=".35" />
        <text x="262" y="128" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="11" fill="#c4d6ff" textAnchor="start">
          Interviews
        </text>
        <text x="262" y="155" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="18" fill="#eaf2ff" textAnchor="start">
          Live
        </text>
        <rect x="374" y="106" width="114" height="62" rx="12" fill="#fff" fillOpacity=".12" stroke="#bed4ff" strokeOpacity=".35" />
        <text x="386" y="128" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="11" fill="#c4d6ff" textAnchor="start">
          Shortlisted
        </text>
        <text x="386" y="155" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="18" fill="#eaf2ff" textAnchor="start">
          Ready
        </text>
        <rect x="126" y="180" width="362" height="106" rx="12" fill="#fff" fillOpacity=".08" />
        <path
          d="M138 270 C 180 250, 200 262, 240 236 S 320 214, 360 224 S 440 200, 476 196"
          stroke="#9fe6ff"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <path
          d="M138 270 C 180 250, 200 262, 240 236 S 320 214, 360 224 S 440 200, 476 196 L476 280 L138 280Z"
          fill="#7fe0ff"
          fillOpacity=".14"
        />
        <rect x="126" y="300" width="362" height="34" rx="10" fill="#fff" fillOpacity="0.13" />
        <g clipPath="url(#feat_cp3)">
          <circle cx="146" cy="317" r="11" fill="#7fc4ff" />
          <circle cx="146" cy="315" r="3.7" fill="#fff" fillOpacity=".9" />
          <ellipse cx="146" cy="325.6" rx="6.8" ry="5.5" fill="#fff" fillOpacity=".9" />
        </g>
        <rect x="166" y="313" width="150" height="7" rx="3.5" fill="#fff" fillOpacity=".55" />
        <rect x="430" y="307" width="46" height="20" rx="10" fill="#3fa7ff" fillOpacity=".4" stroke="#7fd0ff" />
        <text x="453" y="322" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="12" fill="#e8f6ff" textAnchor="middle">
          88
        </text>
        <rect x="126" y="342" width="362" height="34" rx="10" fill="#fff" fillOpacity="0.105" />
        <g clipPath="url(#feat_cp4)">
          <circle cx="146" cy="359" r="11" fill="#a6b8ff" />
          <circle cx="146" cy="357" r="3.7" fill="#fff" fillOpacity=".9" />
          <ellipse cx="146" cy="367.6" rx="6.8" ry="5.5" fill="#fff" fillOpacity=".9" />
        </g>
        <rect x="166" y="355" width="130" height="7" rx="3.5" fill="#fff" fillOpacity=".55" />
        <rect x="430" y="349" width="46" height="20" rx="10" fill="#3fa7ff" fillOpacity=".4" stroke="#7fd0ff" />
        <text x="453" y="364" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="12" fill="#e8f6ff" textAnchor="middle">
          81
        </text>
        <rect x="126" y="384" width="362" height="34" rx="10" fill="#fff" fillOpacity="0.08" />
        <g clipPath="url(#feat_cp5)">
          <circle cx="146" cy="401" r="11" fill="#8fe6d6" />
          <circle cx="146" cy="399" r="3.7" fill="#fff" fillOpacity=".9" />
          <ellipse cx="146" cy="409.6" rx="6.8" ry="5.5" fill="#fff" fillOpacity=".9" />
        </g>
        <rect x="166" y="397" width="110" height="7" rx="3.5" fill="#fff" fillOpacity=".55" />
        <rect x="430" y="391" width="46" height="20" rx="10" fill="#3fa7ff" fillOpacity=".4" stroke="#7fd0ff" />
        <text x="453" y="406" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="12" fill="#e8f6ff" textAnchor="middle">
          76
        </text>
      </svg>
    ),
  },
  {
    n: '08',
    title: 'Candidate Management',
    desc: 'Move people through your pipeline with context that travels with them.',
    chips: ['Pipeline', 'Shared context'],
    bg: 'linear-gradient(135deg,#17a0d0,#0e4090)',
    renderVisual: () => (
      <svg aria-hidden="true" viewBox="0 0 520 480" preserveAspectRatio="xMidYMid meet" fill="none" className={s.visSvg}>
        <defs>
          <clipPath id="feat_cp6">
            <circle cx="58" cy="126" r="12" />
          </clipPath>
          <clipPath id="feat_cp7">
            <circle cx="58" cy="204" r="12" />
          </clipPath>
          <clipPath id="feat_cp8">
            <circle cx="58" cy="282" r="12" />
          </clipPath>
          <clipPath id="feat_cp9">
            <circle cx="218" cy="126" r="12" />
          </clipPath>
          <clipPath id="feat_cp10">
            <circle cx="218" cy="204" r="12" />
          </clipPath>
          <clipPath id="feat_cp11">
            <circle cx="378" cy="126" r="12" />
          </clipPath>
          <clipPath id="feat_cp12">
            <circle cx="22" cy="22" r="12" />
          </clipPath>
        </defs>
        <circle cx="136" cy="209" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="118" cy="380" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="90" cy="146" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="225" cy="348" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="269" cy="252" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="313" cy="118" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="268" cy="139" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="156" cy="286" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="481" cy="214" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="359" cy="152" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="217" cy="337" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="358" cy="49" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="373" cy="64" r="1.4" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="284" cy="126" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="330" cy="52" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="270" cy="379" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <rect x="24" y="56" width="152" height="360" rx="18" fill="#fff" fillOpacity="0.09" stroke="#bed4ff" strokeOpacity="0.4" />
        <text x="40" y="86" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="11" fill="#d0e0ff" textAnchor="start" letterSpacing="2">
          APPLIED
        </text>
        <rect x="184" y="56" width="152" height="360" rx="18" fill="#fff" fillOpacity="0.09" stroke="#bed4ff" strokeOpacity="0.4" />
        <text x="200" y="86" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="11" fill="#d0e0ff" textAnchor="start" letterSpacing="2">
          INTERVIEW
        </text>
        <rect x="344" y="56" width="152" height="360" rx="18" fill="#fff" fillOpacity="0.16" stroke="#a9efff" strokeOpacity="0.8" />
        <text x="360" y="86" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="11" fill="#d0e0ff" textAnchor="start" letterSpacing="2">
          SHORTLIST
        </text>
        <rect x="36" y="104" width="128" height="64" rx="12" fill="#fff" fillOpacity=".14" stroke="#bed4ff" strokeOpacity=".35" />
        <g clipPath="url(#feat_cp6)">
          <circle cx="58" cy="126" r="12" fill="#7fc4ff" />
          <circle cx="58" cy="123.8" r="4.1" fill="#fff" fillOpacity=".9" />
          <ellipse cx="58" cy="135.4" rx="7.4" ry="6" fill="#fff" fillOpacity=".9" />
        </g>
        <rect x="78" y="120" width="66" height="7" rx="3.5" fill="#fff" fillOpacity=".6" />
        <rect x="48" y="146" width="94" height="6" rx="3" fill="#fff" fillOpacity=".3" />
        <rect x="36" y="182" width="128" height="64" rx="12" fill="#fff" fillOpacity=".14" stroke="#bed4ff" strokeOpacity=".35" />
        <g clipPath="url(#feat_cp7)">
          <circle cx="58" cy="204" r="12" fill="#a6b8ff" />
          <circle cx="58" cy="201.8" r="4.1" fill="#fff" fillOpacity=".9" />
          <ellipse cx="58" cy="213.4" rx="7.4" ry="6" fill="#fff" fillOpacity=".9" />
        </g>
        <rect x="78" y="198" width="66" height="7" rx="3.5" fill="#fff" fillOpacity=".6" />
        <rect x="48" y="224" width="94" height="6" rx="3" fill="#fff" fillOpacity=".3" />
        <rect x="36" y="260" width="128" height="64" rx="12" fill="#fff" fillOpacity=".14" stroke="#bed4ff" strokeOpacity=".35" />
        <g clipPath="url(#feat_cp8)">
          <circle cx="58" cy="282" r="12" fill="#f2c8ff" />
          <circle cx="58" cy="279.8" r="4.1" fill="#fff" fillOpacity=".9" />
          <ellipse cx="58" cy="291.4" rx="7.4" ry="6" fill="#fff" fillOpacity=".9" />
        </g>
        <rect x="78" y="276" width="66" height="7" rx="3.5" fill="#fff" fillOpacity=".6" />
        <rect x="48" y="302" width="94" height="6" rx="3" fill="#fff" fillOpacity=".3" />
        <rect x="196" y="104" width="128" height="64" rx="12" fill="#fff" fillOpacity=".14" stroke="#bed4ff" strokeOpacity=".35" />
        <g clipPath="url(#feat_cp9)">
          <circle cx="218" cy="126" r="12" fill="#8fe6d6" />
          <circle cx="218" cy="123.8" r="4.1" fill="#fff" fillOpacity=".9" />
          <ellipse cx="218" cy="135.4" rx="7.4" ry="6" fill="#fff" fillOpacity=".9" />
        </g>
        <rect x="238" y="120" width="66" height="7" rx="3.5" fill="#fff" fillOpacity=".6" />
        <rect x="208" y="146" width="94" height="6" rx="3" fill="#fff" fillOpacity=".3" />
        <rect x="196" y="182" width="128" height="64" rx="12" fill="#fff" fillOpacity=".14" stroke="#bed4ff" strokeOpacity=".35" />
        <g clipPath="url(#feat_cp10)">
          <circle cx="218" cy="204" r="12" fill="#ffd9a0" />
          <circle cx="218" cy="201.8" r="4.1" fill="#fff" fillOpacity=".9" />
          <ellipse cx="218" cy="213.4" rx="7.4" ry="6" fill="#fff" fillOpacity=".9" />
        </g>
        <rect x="238" y="198" width="66" height="7" rx="3.5" fill="#fff" fillOpacity=".6" />
        <rect x="208" y="224" width="94" height="6" rx="3" fill="#fff" fillOpacity=".3" />
        <rect x="356" y="104" width="128" height="64" rx="12" fill="#fff" fillOpacity=".14" stroke="#bed4ff" strokeOpacity=".35" />
        <g clipPath="url(#feat_cp11)">
          <circle cx="378" cy="126" r="12" fill="#c4f4ff" />
          <circle cx="378" cy="123.8" r="4.1" fill="#fff" fillOpacity=".9" />
          <ellipse cx="378" cy="135.4" rx="7.4" ry="6" fill="#fff" fillOpacity=".9" />
        </g>
        <rect x="398" y="120" width="66" height="7" rx="3.5" fill="#fff" fillOpacity=".6" />
        <rect x="368" y="146" width="94" height="6" rx="3" fill="#fff" fillOpacity=".3" />
        <g transform="translate(250 300) rotate(-7)">
          <rect
            width="128"
            height="64"
            rx="12"
            fill="#2a50e0"
            stroke="#bfe0ff"
            style={{ filter: 'drop-shadow(0 16px 20px rgba(2,8,60,.7))' }}
          />
          <g clipPath="url(#feat_cp12)">
            <circle cx="22" cy="22" r="12" fill="#ffb3c8" />
            <circle cx="22" cy="19.8" r="4.1" fill="#fff" fillOpacity=".9" />
            <ellipse cx="22" cy="31.4" rx="7.4" ry="6" fill="#fff" fillOpacity=".9" />
          </g>
          <rect x="42" y="16" width="66" height="7" rx="3.5" fill="#fff" fillOpacity=".8" />
          <rect x="12" y="42" width="94" height="6" rx="3" fill="#fff" fillOpacity=".4" />
        </g>
        <path d="M310 330l22 10-9 3-4 9z" fill="#fff" stroke="#0d2a8f" strokeWidth="1.4" strokeLinejoin="round" />
        <rect x="150" y="428" width="220" height="30" rx="15" fill="#0d2a8f" stroke="#7fd0ff" />
        <text x="260" y="448" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="12" fill="#dff3ff" textAnchor="middle">
          Context travels with them
        </text>
      </svg>
    ),
  },
  {
    n: '09',
    title: 'AI Interview Reports',
    desc: 'Shareable, structured reports that make decisions faster.',
    chips: ['Shareable', 'Structured'],
    bg: 'linear-gradient(135deg,#12b5c4,#0c4a8e)',
    renderVisual: () => (
      <svg aria-hidden="true" viewBox="0 0 520 480" preserveAspectRatio="xMidYMid meet" fill="none" className={s.visSvg}>
        <defs>
          <linearGradient id="feat_r9" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#2a50e0" />
            <stop offset="1" stopColor="#12388f" />
          </linearGradient>
          <clipPath id="feat_cp13">
            <circle cx="98" cy="112" r="20" />
          </clipPath>
        </defs>
        <circle cx="257" cy="333" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="90" cy="115" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="193" cy="277" r="1.4" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="61" cy="191" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="378" cy="40" r="1.8" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="106" cy="380" r="1.4" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="236" cy="100" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="46" cy="76" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="466" cy="322" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="216" cy="424" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="490" cy="169" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="134" cy="391" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="415" cy="156" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="163" cy="194" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="382" cy="22" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="478" cy="213" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <rect x="96" y="56" width="300" height="370" rx="20" fill="#fff" fillOpacity=".08" stroke="#c4d8ff" strokeOpacity=".35" />
        <rect x="76" y="46" width="300" height="370" rx="20" fill="#fff" fillOpacity=".12" stroke="#c4d8ff" strokeOpacity=".5" />
        <rect x="56" y="36" width="300" height="370" rx="20" fill="url(#feat_r9)" stroke="#d0e0ff" strokeOpacity=".8" />
        <text x="82" y="74" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="11" fill="#8fdcff" textAnchor="start" letterSpacing="2">
          INTERVIEW REPORT
        </text>
        <g clipPath="url(#feat_cp13)">
          <circle cx="98" cy="112" r="20" fill="#7fa0ff" />
          <circle cx="98" cy="108.4" r="6.8" fill="#fff" fillOpacity=".9" />
          <ellipse cx="98" cy="127.6" rx="12.4" ry="10" fill="#fff" fillOpacity=".9" />
        </g>
        <rect x="130" y="98" width="110" height="9" rx="4.5" fill="#fff" fillOpacity=".85" />
        <rect x="130" y="118" width="76" height="7" rx="3.5" fill="#fff" fillOpacity=".45" />
        <circle cx="130" cy="214" r="44" stroke="#fff" strokeOpacity=".15" strokeWidth="14" />
        <circle cx="130" cy="214" r="44" stroke="#5fc2ff" strokeWidth="14" strokeDasharray="120 277" transform="rotate(-90 130 214)" />
        <circle
          cx="130"
          cy="214"
          r="44"
          stroke="#a8f0ff"
          strokeWidth="14"
          strokeDasharray="70 277"
          strokeDashoffset="-124"
          transform="rotate(-90 130 214)"
        />
        <text x="130" y="220" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="20" fill="#fff" textAnchor="middle">
          86
        </text>
        <text x="200" y="186" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="12" fill="#d0e0ff" textAnchor="start">
          Clarity
        </text>
        <rect x="200" y="192" width="130" height="6" rx="3" fill="#fff" fillOpacity=".16" />
        <rect x="200" y="192" width="110" height="6" rx="3" fill="#7fe0ff" />
        <text x="200" y="216" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="12" fill="#d0e0ff" textAnchor="start">
          Depth
        </text>
        <rect x="200" y="222" width="130" height="6" rx="3" fill="#fff" fillOpacity=".16" />
        <rect x="200" y="222" width="90" height="6" rx="3" fill="#7fe0ff" />
        <text x="200" y="246" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="12" fill="#d0e0ff" textAnchor="start">
          Relevance
        </text>
        <rect x="200" y="252" width="130" height="6" rx="3" fill="#fff" fillOpacity=".16" />
        <rect x="200" y="252" width="126" height="6" rx="3" fill="#7fe0ff" />
        <rect x="82" y="290" width="240" height="7" rx="3.5" fill="#fff" fillOpacity="0.5" />
        <rect x="82" y="314" width="220" height="7" rx="3.5" fill="#fff" fillOpacity="0.4" />
        <rect x="82" y="338" width="160" height="7" rx="3.5" fill="#fff" fillOpacity="0.3" />
        <rect x="82" y="364" width="122" height="30" rx="15" fill="#3fa7ff" fillOpacity=".3" stroke="#7fd0ff" />
        <text x="143" y="384" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="12" fill="#e8f6ff" textAnchor="middle">
          Recommended
        </text>
        <g style={{ filter: 'drop-shadow(0 14px 18px rgba(2,8,60,.6))' }}>
          <rect x="330" y="300" width="150" height="48" rx="24" fill="#fff" />
        </g>
        <g stroke="#1f4fe0" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="356" cy="324" r="5" />
          <circle cx="372" cy="316" r="5" />
          <circle cx="372" cy="332" r="5" />
          <path d="M360 322l8-5M360 326l8 5" />
        </g>
        <text x="388" y="329" fontFamily="Nunito,sans-serif" fontWeight="800" fontSize="15" fill="#12288a" textAnchor="start">
          Share
        </text>
        <circle cx="344" cy="150" r="26" fill="#3fa7ff" stroke="#fff" strokeOpacity=".8" strokeWidth="3" />
        <path d="M333 150l8 8 14-16" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
]

function Card01Visual() {
  const bars = useMemo(() => buildWaveBars(40, 60, 6), [])
  return (
    <>
      <svg aria-hidden="true" viewBox="0 0 520 480" preserveAspectRatio="xMidYMid meet" fill="none" className={s.visSvg}>
        <defs>
          <radialGradient id="feat_o1" cx="35%" cy="30%" r="75%">
            <stop offset="0" stopColor="#f1fcff" />
            <stop offset=".35" stopColor="#6fd6ff" />
            <stop offset="1" stopColor="#1f6bff" />
          </radialGradient>
          <radialGradient id="feat_h1">
            <stop offset="0" stopColor="#7fd0ff" stopOpacity=".65" />
            <stop offset="1" stopColor="#7fd0ff" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="88" cy="311" r="1" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="80" cy="273" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="353" cy="214" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="269" cy="34" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="331" cy="410" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="248" cy="156" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="322" cy="72" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="31" cy="33" r="1.8" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="24" cy="215" r="1.8" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="236" cy="391" r="1" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="133" cy="411" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="303" cy="139" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="366" cy="132" r="1.4" fill="#cfe8ff" fillOpacity="0.5" />
        <circle cx="494" cy="31" r="1.4" fill="#cfe8ff" fillOpacity="0.7" />
        <circle cx="492" cy="348" r="1" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="342" cy="390" r="1.4" fill="#cfe8ff" fillOpacity="0.3" />
        <circle cx="260" cy="190" r="190" fill="url(#feat_h1)" className={s.pulse} />
        <g transform="rotate(-16 260 190)">
          <ellipse cx="260" cy="190" rx="230" ry="84" stroke="#9fd0ff" strokeOpacity=".4" />
          <ellipse cx="260" cy="190" rx="178" ry="64" stroke="#9fd0ff" strokeOpacity=".55" />
          <ellipse cx="260" cy="190" rx="124" ry="44" stroke="#c6e6ff" strokeOpacity=".75" />
          <circle cx="490" cy="190" r="6" fill="#bfeaff" />
          <circle cx="82" cy="170" r="5" fill="#fff" />
          <circle cx="360" cy="228" r="4" fill="#9fe0ff" />
        </g>
        <circle cx="260" cy="190" r="62" fill="url(#feat_o1)" />
        <ellipse cx="240" cy="166" rx="20" ry="12" fill="#fff" fillOpacity=".65" transform="rotate(-25 240 166)" />
        <rect x="22" y="50" width="206" height="40" rx="20" fill="#fff" fillOpacity=".13" stroke="#bed4ff" strokeOpacity=".5" />
        <text x="40" y="75" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="13" fill="#eaf2ff" textAnchor="start">
          Tell me about your last launch.
        </text>
        <rect x="300" y="300" width="190" height="40" rx="20" fill="#0d2a8f" stroke="#7fd0ff" />
        <circle cx="324" cy="320" r="3.5" fill="#7fd0ff" />
        <circle cx="338" cy="320" r="3.5" fill="#7fd0ff" fillOpacity=".7" />
        <circle cx="352" cy="320" r="3.5" fill="#7fd0ff" fillOpacity=".4" />
        <text x="368" y="325" fontFamily="Nunito,sans-serif" fontWeight="700" fontSize="13" fill="#dff3ff" textAnchor="start">
          Listening…
        </text>
      </svg>
      <div className={s.barsRow} aria-hidden="true">
        {bars.map((b, idx) => (
          <span key={idx} className={s.bar} style={{ height: `${b.h}px`, opacity: b.o }} />
        ))}
      </div>
    </>
  )
}

export function FeaturesDeck() {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const cardRefs = useRef<(HTMLElement | null)[]>([])

  useEffect(() => {
    const track = trackRef.current
    if (!track) return
    const n = DECK_CARDS.length
    let tick = false
    let rafId = 0

    const update = () => {
      tick = false
      const r = track.getBoundingClientRect()
      const total = Math.max(1, track.offsetHeight - window.innerHeight)
      const prog01 = clamp(-r.top / total, 0, 1)
      const p = prog01 * (n - 1)

      cardRefs.current.forEach((c, i) => {
        if (!c) return
        const d = i - p
        let y: number
        let scale: number
        let o = 1
        let rx = 0
        let b = 1
        let pe = 'auto'
        if (d < -1) {
          o = 0
          y = -600
          scale = 0.8
          rx = 14
          pe = 'none'
        } else if (d <= 0) {
          const t = -d
          y = -t * 420
          rx = t * 14
          scale = 1 - 0.08 * t
          o = clamp(1 - t * 1.7, 0, 1)
          b = 1 - 0.3 * t
          pe = t > 0.4 ? 'none' : 'auto'
        } else {
          const e = Math.min(d, 5)
          y = -e * 30
          scale = 1 - e * 0.032
          b = 1 - e * 0.13
          o = d > 4 ? clamp(5 - d, 0, 1) : 1
          pe = 'none'
        }
        c.style.transform = `translateY(${y}px) rotateX(${rx}deg) scale(${scale})`
        c.style.opacity = String(o)
        c.style.filter = `brightness(${b})`
        c.style.pointerEvents = pe
      })
    }

    const req = () => {
      if (!tick) {
        tick = true
        rafId = requestAnimationFrame(update)
      }
    }

    update()
    window.addEventListener('scroll', req, { passive: true })
    window.addEventListener('resize', req)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('scroll', req)
      window.removeEventListener('resize', req)
    }
  }, [])

  return (
    <section id="features" tabIndex={-1} className={s.wrap}>
      <div ref={trackRef} className={s.track}>
        <div className={s.stage}>
          <div className={s.hero}>
            <h2 className={s.heroTitle}>
              Nine ways it <em>listens closer.</em>
            </h2>
            <p className={s.heroCopy}>
              One platform for candidates who want to be understood and recruiters who want signal, not noise.
            </p>
          </div>
          <div className={s.deck}>
            {DECK_CARDS.map((card, i) => (
              <article
                key={card.n}
                ref={(el) => {
                  cardRefs.current[i] = el
                }}
                className={s.sc}
                style={{
                  zIndex: 100 - i,
                  background: card.bg,
                  transform: `translateY(${-Math.min(i, 5) * 30}px) rotateX(0deg) scale(${1 - Math.min(i, 5) * 0.032})`,
                  opacity: i > 4 ? clamp(5 - i, 0, 1) : 1,
                  filter: `brightness(${1 - Math.min(i, 5) * 0.13})`,
                  pointerEvents: i === 0 ? 'auto' : 'none',
                }}
              >
                <div className={s.txt}>
                  <h3>{card.title}</h3>
                  <p>{card.desc}</p>
                  <div className={s.chips}>
                    {card.chips.map((chip) => (
                      <span key={chip} className={s.chip}>
                        {chip}
                      </span>
                    ))}
                  </div>
                </div>
                <div className={s.vis}>{card.renderVisual()}</div>
              </article>
            ))}
          </div>
        </div>
      </div>

      <div className={s.outro}>
        <p>Signal, not noise.</p>
      </div>
    </section>
  )
}
