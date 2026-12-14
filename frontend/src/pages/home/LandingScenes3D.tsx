import { Suspense, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Environment, Float, Lightformer, Line } from '@react-three/drei'
import * as THREE from 'three'
import {
  heroScrollState,
  journeyScrollState,
  pointerNorm,
  portalScrollState,
  usePointerTracking,
} from './landingScroll'

function makeGlassCardTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
) {
  const canvas = document.createElement('canvas')
  canvas.width = w * 2
  canvas.height = h * 2
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.scale(2, 2)
    // Glass card background + subtle border
    const grad = ctx.createLinearGradient(0, 0, w, h)
    grad.addColorStop(0, 'rgba(18, 48, 132, 0.86)')
    grad.addColorStop(1, 'rgba(8, 25, 82, 0.88)')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.roundRect(1, 1, w - 2, h - 2, 16)
    ctx.fill()
    ctx.strokeStyle = 'rgba(142, 197, 255, 0.34)'
    ctx.lineWidth = 1.5
    ctx.stroke()
    draw(ctx, w, h)
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number) {
  const words = text.split(' ')
  let line = ''
  let cy = y
  for (const w of words) {
    const test = line ? `${line} ${w}` : w
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, cy)
      line = w
      cy += lh
    } else {
      line = test
    }
  }
  if (line) ctx.fillText(line, x, cy)
  return cy
}

type SceneProps = {
  mobile: boolean
  reduced: boolean
  active?: boolean
}

const smooth01 = (t: number) => t * t * (3 - 2 * t)
const stageWeight = (index: number) => THREE.MathUtils.clamp(1 - Math.abs(journeyScrollState.v * 3 - index), 0, 1)

/* ── Shared floating particle field ── */
function Particles3D({
  count = 900,
  radius = 7,
  size = 26,
  color = '#8ec5ff',
  speed = 0.05,
  flatten = 0.7,
}: {
  count?: number
  radius?: number
  size?: number
  color?: string
  speed?: number
  flatten?: number
}) {
  const ref = useRef<THREE.Points | null>(null)
  const { geo, mat } = useMemo(() => {
    const geometry = new THREE.BufferGeometry()
    const pos = new Float32Array(count * 3)
    const sizes = new Float32Array(count)
    const phases = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const r = radius * Math.cbrt(Math.random())
      const th = Math.random() * Math.PI * 2
      const ph = Math.acos(2 * Math.random() - 1)
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th)
      pos[i * 3 + 1] = r * Math.sin(ph) * Math.sin(th) * flatten
      pos[i * 3 + 2] = r * Math.cos(ph)
      sizes[i] = 0.3 + Math.random() * 1.2
      phases[i] = Math.random() * 6.28
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(color) },
        uSize: { value: size },
        uPR: { value: Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2) },
      },
      vertexShader: `
        attribute float aSize;
        attribute float aPhase;
        uniform float uTime;
        uniform float uSize;
        uniform float uPR;
        varying float vA;
        void main() {
          vec3 p = position;
          p.y += sin(uTime * 0.4 + aPhase) * 0.18;
          p.x += cos(uTime * 0.3 + aPhase * 1.7) * 0.12;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uSize * aSize * uPR / -mv.z;
          vA = 0.35 + 0.65 * (sin(uTime * 0.9 + aPhase) * 0.5 + 0.5);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, d);
          gl_FragColor = vec4(uColor, a * a * vA);
        }
      `,
    })
    return { geo: geometry, mat: material }
  }, [count, radius, size, color, flatten])

  useFrame(({ clock }, delta) => {
    mat.uniforms.uTime.value = clock.elapsedTime
    if (ref.current) ref.current.rotation.y += delta * speed
  })

  return <points ref={ref} geometry={geo} material={mat} frustumCulled={false} />
}

/* ── Fresnel holographic material & 3D AI bust shared across Hero/Journey ── */
const HOLO_VERT = `
  varying vec3 vN;
  varying vec3 vW;
  varying vec3 vV;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    vN = normalize(mat3(modelMatrix) * normal);
    vV = normalize(cameraPosition - w.xyz);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`

const HOLO_FRAG = `
  uniform float uTime;
  uniform vec3 uA;
  uniform vec3 uB;
  uniform float uSpeak;
  uniform float uOpacity;
  varying vec3 vN;
  varying vec3 vW;
  varying vec3 vV;
  void main() {
    float f = pow(1.0 - clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0), 2.2);
    float scan = smoothstep(0.55, 1.0, sin(vW.y * 70.0 - uTime * 1.8) * 0.5 + 0.5);
    float sweep = smoothstep(0.0, 0.06, abs(fract(vW.y * 0.35 - uTime * 0.12) - 0.5));
    float grid = smoothstep(0.96, 1.0, max(sin(vW.x * 90.0), sin(vW.y * 90.0)));
    vec3 col = mix(uA, uB, f + 0.25 * scan + uSpeak * 0.25);
    float a = (0.10 + f * 0.9 + scan * 0.10 + grid * 0.06 + (1.0 - sweep) * 0.35) * uOpacity;
    gl_FragColor = vec4(col * (1.0 + f * 1.4), a);
  }
`

function HolographicBust({ speak = 0.5, opacity = 1 }: { speak?: number; opacity?: number }) {
  const holoMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: HOLO_VERT,
        fragmentShader: HOLO_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uA: { value: new THREE.Color('#2f6bff') },
          uB: { value: new THREE.Color('#5ef2ff') },
          uSpeak: { value: 0 },
          uOpacity: { value: 1 },
        },
      }),
    [],
  )
  const bustRef = useRef<THREE.Group | null>(null)
  const mouthRef = useRef<THREE.Mesh | null>(null)
  const coreRef = useRef<THREE.Mesh | null>(null)

  const geometries = useMemo(() => {
    const profile = [
      [0, -1.3],
      [0.95, -1.3],
      [1.04, -1.15],
      [1, -0.95],
      [0.86, -0.8],
      [0.6, -0.7],
      [0.34, -0.63],
      [0.17, -0.55],
      [0.15, -0.45],
      [0.14, -0.2],
      [0, -0.2],
    ].map(([x, y]) => new THREE.Vector2(x, y))
    const shoulders = new THREE.LatheGeometry(profile, 72)
    shoulders.scale(0.82, 1, 0.5)
    shoulders.translate(0, 0.3, 0)

    const head = new THREE.SphereGeometry(0.3, 64, 48)
    const pos = head.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      const jaw = THREE.MathUtils.smoothstep(-y, 0.02, 0.27)
      pos.setXYZ(i, x * (1 - jaw * 0.34), y * 1.28, z * (1 - jaw * 0.1) * 1.05)
    }
    head.computeVertexNormals()
    head.translate(0, 0.12, 0.01)
    return [shoulders, head] as const
  }, [])

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime()
    holoMat.uniforms.uTime.value = t
    holoMat.uniforms.uOpacity.value = opacity
    const pulse = 0.5 + 0.5 * Math.sin(t * 7) * Math.sin(t * 2.3)
    holoMat.uniforms.uSpeak.value = pulse * speak
    if (bustRef.current) {
      bustRef.current.rotation.y = Math.sin(t * 0.35) * 0.18 + pointerNorm.x * 0.35
      bustRef.current.rotation.x = -pointerNorm.y * 0.06
      bustRef.current.position.y = Math.sin(t * 0.9) * 0.03
      bustRef.current.rotation.z = Math.sin(t * 0.5) * 0.012
    }
    if (mouthRef.current) mouthRef.current.scale.x = 0.7 + pulse * 0.5
    if (coreRef.current) coreRef.current.scale.setScalar(1 + Math.sin(t * 2) * 0.08 + pulse * 0.15)
  })

  return (
    <group ref={bustRef} position={[0, 0.25, 0]}>
      {geometries.map((geo, idx) => (
        <group key={idx}>
          <mesh geometry={geo}>
            <meshPhysicalMaterial
              color={idx === 0 ? '#071436' : '#0b1f52'}
              metalness={idx === 0 ? 0.85 : 0.92}
              roughness={idx === 0 ? 0.24 : 0.12}
              clearcoat={1}
              clearcoatRoughness={idx === 0 ? 0.1 : 0.04}
              envMapIntensity={idx === 0 ? 1.5 : 2}
              transparent
              opacity={(idx === 0 ? 0.94 : 0.96) * opacity}
            />
          </mesh>
          <mesh geometry={geo} scale={1.012} material={holoMat} />
          <mesh geometry={geo} scale={1.03}>
            <meshBasicMaterial
              color={idx === 1 ? '#5ef2ff' : '#2f6bff'}
              wireframe
              transparent
              opacity={(idx === 1 ? 0.09 : 0.06) * opacity}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
            />
          </mesh>
        </group>
      ))}
      <mesh ref={mouthRef} position={[0, 0.16, 0.32]}>
        <planeGeometry args={[0.4, 0.02]} />
        <meshBasicMaterial color="#5ef2ff" transparent opacity={0.95 * opacity} blending={THREE.AdditiveBlending} />
      </mesh>
      <mesh ref={coreRef} position={[0, -0.62, 0.5]}>
        <sphereGeometry args={[0.06, 24, 24]} />
        <meshBasicMaterial color="#aef8ff" transparent opacity={opacity} />
      </mesh>
      <pointLight position={[0, -0.5, 0.9]} intensity={2.2} color="#5ef2ff" distance={3} />
    </group>
  )
}

/* ───────────────────────────── 1. HERO 3D SCENE ───────────────────────────── */
function HeroCameraRig({ mobile }: { mobile: boolean }) {
  const { camera } = useThree()
  const target = useMemo(() => new THREE.Vector3(), [])

  useFrame((_, delta) => {
    const k = 1 - Math.exp(-delta * 3)
    pointerNorm.sx += (pointerNorm.x - pointerNorm.sx) * k
    pointerNorm.sy += (pointerNorm.y - pointerNorm.sy) * k
    const s = heroScrollState.v
    const zBase = mobile ? 7.6 : 6.2
    camera.position.x = pointerNorm.sx * 0.7 + s * 1.2
    camera.position.y = 0.1 + pointerNorm.sy * 0.3 - s * 0.8
    camera.position.z = zBase + s * 4.5
    target.set(mobile ? 0 : 1.9 - s * 0.6, s * 0.3, 0)
    camera.lookAt(target)
  })
  return null
}

function OrbitRings({ mobile }: { mobile: boolean }) {
  const r1 = useRef<THREE.Group | null>(null)
  const r2 = useRef<THREE.Group | null>(null)
  const r3 = useRef<THREE.Group | null>(null)

  useFrame((_, delta) => {
    if (r1.current) r1.current.rotation.y += delta * 0.35
    if (r2.current) r2.current.rotation.y -= delta * 0.22
    if (r3.current) r3.current.rotation.y += delta * 0.12
  })

  const ringMesh = (rad: number, op = 0.22) => (
    <mesh rotation={[Math.PI / 2, 0, 0]}>
      <torusGeometry args={[rad, 0.004, 8, 160]} />
      <meshBasicMaterial color="#8ec5ff" transparent opacity={op} blending={THREE.AdditiveBlending} />
    </mesh>
  )

  return (
    <group position={[0, 0.2, 0]} rotation={[0.28, 0, 0.12]}>
      <group ref={r1}>
        {ringMesh(1.9)}
        {[0, 2.1, 4.2].map((a, idx) => (
          <mesh key={idx} position={[Math.cos(a) * 1.9, 0, Math.sin(a) * 1.9]}>
            <octahedronGeometry args={[0.07, 0]} />
            <meshStandardMaterial color="#5ef2ff" emissive="#5ef2ff" emissiveIntensity={2} />
          </mesh>
        ))}
      </group>
      <group ref={r2} rotation={[0.5, 0, -0.3]}>
        {ringMesh(2.5, 0.16)}
        {[0.8, 3, 5.2].map((a, idx) => (
          <mesh key={idx} position={[Math.cos(a) * 2.5, 0, Math.sin(a) * 2.5]}>
            <icosahedronGeometry args={[0.09, 0]} />
            <meshPhysicalMaterial
              color="#9fc4ff"
              metalness={0.9}
              roughness={0.1}
              emissive="#2f6bff"
              emissiveIntensity={0.9}
            />
          </mesh>
        ))}
      </group>
      {!mobile && (
        <group ref={r3} rotation={[-0.4, 0, 0.5]}>
          {ringMesh(3.1, 0.1)}
          {[0, 2.1, 4.2].map((a, idx) => (
            <mesh key={idx} position={[Math.cos(a * 1.4) * 3.1, 0, Math.sin(a * 1.4) * 3.1]}>
              <sphereGeometry args={[0.055, 16, 16]} />
              <meshBasicMaterial color="#c9d8f5" />
            </mesh>
          ))}
        </group>
      )}
    </group>
  )
}

function VoiceBars3D({ count = 72 }: { count?: number }) {
  const ref = useRef<THREE.InstancedMesh | null>(null)
  const dummy = useMemo(() => new THREE.Matrix4(), [])
  const quat = useMemo(() => new THREE.Quaternion(), [])
  const pos = useMemo(() => new THREE.Vector3(), [])
  const scl = useMemo(() => new THREE.Vector3(), [])
  const euler = useMemo(() => new THREE.Euler(), [])

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const mesh = ref.current
    if (!mesh) return
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2
      const h =
        0.08 +
        0.55 * Math.pow(Math.abs(Math.sin(a * 3 + t * 2.2) * Math.sin(a * 7 - t * 1.3) * Math.sin(t * 1.1 + i * 0.1)), 1.5)
      pos.set(Math.cos(a) * 1.35, -1.28 + h / 2, Math.sin(a) * 1.35)
      euler.set(0, -a, 0)
      quat.setFromEuler(euler)
      scl.set(0.022, h, 0.022)
      dummy.compose(pos, quat, scl)
      mesh.setMatrixAt(i, dummy)
    }
    mesh.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]}>
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial color="#5ef2ff" transparent opacity={0.85} blending={THREE.AdditiveBlending} />
    </instancedMesh>
  )
}

function FloorRings() {
  return (
    <group position={[0, -1.32, 0]}>
      {[1, 1.35, 1.8, 2.4].map((r, idx) => (
        <mesh key={r} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[r, r + 0.008, 128]} />
          <meshBasicMaterial
            color={idx === 1 ? '#5ef2ff' : '#2f6bff'}
            transparent
            opacity={0.5 - idx * 0.1}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      ))}
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[2.6, 64]} />
        <meshBasicMaterial color="#1d46c8" transparent opacity={0.1} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
    </group>
  )
}

function FlowArc({ from, to, count = 46 }: { from: THREE.Vector3; to: THREE.Vector3; count?: number }) {
  const curve = useMemo(() => {
    const mid = from.clone().lerp(to, 0.5).add(new THREE.Vector3(0, 1.4, -0.8))
    return new THREE.CatmullRomCurve3([from, mid, to])
  }, [from, to])
  const points = useMemo(() => curve.getPoints(80), [curve])
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
    return g
  }, [count])
  const tmp = useMemo(() => new THREE.Vector3(), [])

  useFrame(({ clock }) => {
    const attr = geo.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < count; i++) {
      const p = (clock.elapsedTime * 0.18 + i / count) % 1
      curve.getPoint(p, tmp)
      attr.setXYZ(i, tmp.x + Math.sin(i * 12.9 + p * 9) * 0.05, tmp.y + Math.cos(i * 7.7 + p * 7) * 0.05, tmp.z)
    }
    attr.needsUpdate = true
  })

  return (
    <group>
      <Line points={points} color="#5ef2ff" transparent opacity={0.22} lineWidth={1} />
      <points geometry={geo}>
        <pointsMaterial
          color="#aef8ff"
          size={0.045}
          transparent
          opacity={0.95}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          sizeAttenuation
        />
      </points>
    </group>
  )
}

function FloatingCards3D({ mobile }: { mobile: boolean }) {
  const leftPos = useMemo(() => new THREE.Vector3(-2, 1.6, 0.3), [])
  const rightPos = useMemo(() => new THREE.Vector3(2, 1, 0.2), [])

  const { resumeTex, questionsTex, signalTex } = useMemo(() => {
    const rTex = makeGlassCardTexture(240, 210, (ctx) => {
      ctx.fillStyle = '#8ec5ff'
      ctx.font = '600 11px monospace'
      ctx.fillText('RESUME.PDF', 18, 28)
      const bars = [
        [108, 'rgba(255,255,255,0.75)', 10],
        [200, 'rgba(255,255,255,0.16)', 7],
        [170, 'rgba(255,255,255,0.16)', 7],
        [136, 'rgba(94,242,255,0.58)', 7],
        [198, 'rgba(255,255,255,0.16)', 7],
        [152, 'rgba(47,107,255,0.68)', 7],
      ] as const
      let y = 52
      bars.forEach(([bw, col, bh]) => {
        ctx.fillStyle = col
        ctx.beginPath()
        ctx.roundRect(18, y, bw, bh, 4)
        ctx.fill()
        y += 17
      })
      const tags = ['TypeScript', 'Payments', 'Lead']
      let tx = 18
      ctx.font = '500 10px sans-serif'
      tags.forEach((tag) => {
        const tw = ctx.measureText(tag).width + 18
        ctx.strokeStyle = 'rgba(94,242,255,0.48)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(tx, 166, tw, 22, 11)
        ctx.stroke()
        ctx.fillStyle = '#5ef2ff'
        ctx.fillText(tag, tx + 9, 180)
        tx += tw + 7
      })
    })

    const qTex = makeGlassCardTexture(280, 232, (ctx) => {
      ctx.fillStyle = '#5ef2ff'
      ctx.font = '600 11px monospace'
      ctx.fillText('PERSONALISED QUESTIONS', 18, 28)
      const qs = [
        'Tell me about scaling the payments service.',
        'What trade-offs led you to event sourcing?',
        'How did you mentor your junior engineers?',
      ]
      let qy = 46
      qs.forEach((txt, idx) => {
        ctx.fillStyle = idx === 0 ? 'rgba(47,107,255,0.34)' : 'rgba(255,255,255,0.06)'
        ctx.beginPath()
        ctx.roundRect(16, qy, 248, 52, 10)
        ctx.fill()
        if (idx === 0) {
          ctx.strokeStyle = 'rgba(94,242,255,0.6)'
          ctx.lineWidth = 1
          ctx.stroke()
        }
        ctx.fillStyle = idx === 0 ? '#ffffff' : 'rgba(201,216,245,0.85)'
        ctx.font = '500 12px sans-serif'
        wrapLines(ctx, txt, 28, qy + 21, 224, 16)
        qy += 60
      })
    })

    const sTex = makeGlassCardTexture(196, 132, (ctx) => {
      ctx.fillStyle = '#8ec5ff'
      ctx.font = '600 11px monospace'
      ctx.fillText('LIVE SIGNAL', 16, 26)
      const heights = [40, 70, 55, 90, 62, 80, 48]
      heights.forEach((hv, idx) => {
        const bh = (hv / 100) * 44
        const x = 16 + idx * 24
        const y = 92 - bh
        const g = ctx.createLinearGradient(x, 92, x, y)
        g.addColorStop(0, '#2f6bff')
        g.addColorStop(1, '#5ef2ff')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.roundRect(x, y, 18, bh, 3)
        ctx.fill()
      })
      ctx.fillStyle = 'rgba(201,216,245,0.75)'
      ctx.font = '500 11px sans-serif'
      ctx.fillText('Clarity', 16, 114)
      ctx.fillStyle = '#5ef2ff'
      ctx.font = '600 11px monospace'
      ctx.fillText('Sample', 132, 114)
    })

    return { resumeTex: rTex, questionsTex: qTex, signalTex: sTex }
  }, [])

  return (
    <>
      <Float speed={1.4} rotationIntensity={0.15} floatIntensity={0.6}>
        <mesh position={leftPos} rotation={[0, 0.42, 0]}>
          <planeGeometry args={[1.5, 1.32]} />
          <meshBasicMaterial map={resumeTex} transparent depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      </Float>

      <Float speed={1.2} rotationIntensity={0.15} floatIntensity={0.5}>
        <mesh position={rightPos} rotation={[0, -0.38, 0]}>
          <planeGeometry args={[1.82, 1.5]} />
          <meshBasicMaterial map={questionsTex} transparent depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      </Float>

      {!mobile && (
        <Float speed={1.6} rotationIntensity={0.2} floatIntensity={0.7}>
          <mesh position={[2.2, -1, 1]} rotation={[0, -0.3, 0]}>
            <planeGeometry args={[1.22, 0.82]} />
            <meshBasicMaterial map={signalTex} transparent depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
        </Float>
      )}

      <FlowArc
        from={leftPos.clone().add(new THREE.Vector3(0.5, 0.2, 0))}
        to={rightPos.clone().add(new THREE.Vector3(-0.5, 0, 0))}
        count={mobile ? 24 : 46}
      />
    </>
  )
}

function ConnectiveArcs() {
  const curves = useMemo(() => {
    const center = new THREE.Vector3(0, 0.15, 0)
    return [
      [-2.2, 1.5, -0.6],
      [2.4, 2, -0.9],
      [-2.6, -0.9, -0.2],
      [2.2, -1, 0.4],
      [0.3, 2.4, -1.2],
    ].map(([x, y, z]) => {
      const end = new THREE.Vector3(x, y, z)
      const mid = center.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 0.3, 0.4))
      return new THREE.QuadraticBezierCurve3(center, mid, end).getPoints(24)
    })
  }, [])

  return (
    <>
      {curves.map((pts, idx) => (
        <Line key={idx} points={pts} color={idx % 2 ? '#8ec5ff' : '#5ef2ff'} transparent opacity={0.16} lineWidth={0.8} />
      ))}
    </>
  )
}

export function HeroScene({ mobile, reduced, active = true }: SceneProps) {
  usePointerTracking()
  return (
    <Canvas
      dpr={[1, mobile ? 1.5 : 1.8]}
      camera={{ position: [0, 0.55, 6.2], fov: 38 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      frameloop={reduced || !active ? 'demand' : 'always'}
      style={{ position: 'absolute', inset: 0 }}
    >
      <Suspense fallback={null}>
        <ambientLight intensity={0.25} />
        <directionalLight position={[3, 4, 3]} intensity={1.6} color="#c9d8ff" />
        <directionalLight position={[-4, 1, -2]} intensity={1.8} color="#2f6bff" />
        <Environment resolution={128} frames={1}>
          <Lightformer form="rect" intensity={4} color="#8ec5ff" position={[-4, 2, 3]} scale={[6, 3, 1]} />
          <Lightformer form="rect" intensity={3} color="#5ef2ff" position={[4, 0, -3]} scale={[4, 6, 1]} />
          <Lightformer form="ring" intensity={2} color="#ffffff" position={[0, 5, 0]} rotation={[Math.PI / 2, 0, 0]} scale={4} />
        </Environment>
        <group position={mobile ? [0, -0.1, 0] : [2.3, 0, 0]}>
          <OrbitRings mobile={mobile} />
          <VoiceBars3D count={mobile ? 48 : 72} />
          <FloorRings />
          <ConnectiveArcs />
        </group>
        {!mobile && (
          <group position={[2.3, 0, 0]}>
            <FloatingCards3D mobile={mobile} />
          </group>
        )}
        <Particles3D count={mobile ? 350 : 1100} radius={8} />
        <HeroCameraRig mobile={mobile} />
      </Suspense>
    </Canvas>
  )
}

/* ───────────────────────────── 2. JOURNEY 3D SCENE ───────────────────────────── */
function StageResume() {
  const groupRef = useRef<THREE.Group | null>(null)
  const bgRef = useRef<THREE.Mesh | null>(null)
  const linesRef = useRef<THREE.Group | null>(null)

  const { geo, from, to } = useMemo(() => {
    const startPos = new Float32Array(2700)
    const endPos = new Float32Array(2700)
    for (let i = 0; i < 900; i++) {
      startPos[i * 3] = (Math.random() - 0.5) * 2.2
      startPos[i * 3 + 1] = (Math.random() - 0.5) * 3
      startPos[i * 3 + 2] = 0.05
      const r = 1.2 + Math.random() * 2.6
      const a = Math.random() * 6.28
      startPos[i * 3] += 0
      endPos[i * 3] = Math.cos(a) * r
      endPos[i * 3 + 1] = (Math.random() - 0.5) * 3
      endPos[i * 3 + 2] = Math.sin(a) * r
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(startPos), 3))
    return { geo: g, from: startPos, to: endPos }
  }, [])

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const p = smooth01(THREE.MathUtils.clamp((journeyScrollState.v * 3 - 0.15) / 0.75, 0, 1))
    const attr = geo.attributes.position as THREE.BufferAttribute
    const arr = attr.array as Float32Array
    for (let i = 0; i < 900; i++) {
      const idx = i * 3
      arr[idx] = from[idx] + (to[idx] - from[idx]) * p + Math.sin(t + i) * 0.01
      arr[idx + 1] = from[idx + 1] + (to[idx + 1] - from[idx + 1]) * p + Math.cos(t * 0.8 + i) * 0.01
      arr[idx + 2] = from[idx + 2] + (to[idx + 2] - from[idx + 2]) * p
    }
    attr.needsUpdate = true
    if (groupRef.current) {
      groupRef.current.rotation.y = Math.sin(t * 0.4) * 0.25 + p * 1.2
      groupRef.current.position.y = Math.sin(t * 0.9) * 0.1
    }
    if (bgRef.current) (bgRef.current.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.9
    if (linesRef.current) linesRef.current.visible = p < 0.6
  })

  return (
    <group ref={groupRef}>
      <mesh ref={bgRef}>
        <planeGeometry args={[2.3, 3.1]} />
        <meshBasicMaterial color="#1a3f9e" transparent opacity={0.9} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <points geometry={geo}>
        <pointsMaterial
          color="#9fe9ff"
          size={0.034}
          transparent
          opacity={0.95}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          sizeAttenuation
        />
      </points>
      <group ref={linesRef} position={[0, 0, 0.02]}>
        <mesh position={[-0.5, 1.15, 0]}>
          <planeGeometry args={[0.9, 0.16]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.9} />
        </mesh>
        {[1.7, 1.55, 1.2, 1.6, 1, 1.45, 1.3].map((w, idx) => (
          <mesh key={idx} position={[-0.95 + w * 0.45, 0.8 - idx * 0.2, 0]}>
            <planeGeometry args={[w * 0.9, 0.07]} />
            <meshBasicMaterial color={idx === 2 ? '#5ef2ff' : '#8ec5ff'} transparent opacity={idx === 2 ? 0.9 : 0.45} />
          </mesh>
        ))}
        <mesh position={[-0.55, -0.75, 0]}>
          <planeGeometry args={[0.8, 0.1]} />
          <meshBasicMaterial color="#2f6bff" />
        </mesh>
        {[1.5, 1.3, 0.9].map((w, idx) => (
          <mesh key={idx} position={[-0.95 + w * 0.45, -0.98 - idx * 0.2, 0]}>
            <planeGeometry args={[w * 0.9, 0.07]} />
            <meshBasicMaterial color="#8ec5ff" transparent opacity={0.4} />
          </mesh>
        ))}
      </group>
    </group>
  )
}

function StageNeural() {
  const groupRef = useRef<THREE.Group | null>(null)
  const nodesRef = useRef<THREE.InstancedMesh | null>(null)
  const lineMatRef = useRef<THREE.LineBasicMaterial | null>(null)
  const dummy = useMemo(() => new THREE.Matrix4(), [])
  const quat = useMemo(() => new THREE.Quaternion(), [])
  const scl = useMemo(() => new THREE.Vector3(), [])

  const { nodes, linesGeo } = useMemo(() => {
    const layers = [6, 9, 9, 6, 3]
    const pts: THREE.Vector3[] = []
    const buckets: number[][] = []
    layers.forEach((count, lIdx) => {
      const bucket: number[] = []
      for (let i = 0; i < count; i++) {
        const y = (i - (count - 1) / 2) * 0.46
        const z = (Math.random() - 0.5) * 1.4
        pts.push(new THREE.Vector3((lIdx - 2) * 1.15, y, z))
        bucket.push(pts.length - 1)
      }
      buckets.push(bucket)
    })
    const verts: number[] = []
    for (let l = 0; l < buckets.length - 1; l++) {
      for (const a of buckets[l]) {
        for (const b of buckets[l + 1]) {
          if (Math.random() < 0.55) {
            verts.push(pts[a].x, pts[a].y, pts[a].z, pts[b].x, pts[b].y, pts[b].z)
          }
        }
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
    return { nodes: pts, linesGeo: g }
  }, [])

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const w = stageWeight(1)
    if (groupRef.current) {
      groupRef.current.rotation.y = Math.sin(t * 0.3) * 0.4
      groupRef.current.scale.setScalar(0.4 + w * 0.6)
    }
    if (lineMatRef.current) lineMatRef.current.opacity = 0.08 + w * 0.3 + Math.sin(t * 3) * 0.04
    const mesh = nodesRef.current
    if (mesh) {
      nodes.forEach((p, idx) => {
        const pulse = 1 + 0.6 * Math.max(0, Math.sin(t * 2.4 - p.x * 1.6 + idx * 0.3)) * w
        scl.setScalar(0.07 * pulse)
        dummy.compose(p, quat, scl)
        mesh.setMatrixAt(idx, dummy)
      })
      mesh.instanceMatrix.needsUpdate = true
    }
  })

  return (
    <group ref={groupRef}>
      <lineSegments geometry={linesGeo}>
        <lineBasicMaterial
          ref={lineMatRef}
          color="#5ef2ff"
          transparent
          opacity={0.3}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </lineSegments>
      <instancedMesh ref={nodesRef} args={[undefined, undefined, nodes.length]}>
        <sphereGeometry args={[1, 16, 16]} />
        <meshBasicMaterial color="#c6f8ff" />
      </instancedMesh>
      <mesh>
        <icosahedronGeometry args={[2.9, 2]} />
        <meshBasicMaterial color="#2f6bff" wireframe transparent opacity={0.07} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
    </group>
  )
}

function StageInterviewer() {
  const ringGroupRef = useRef<THREE.Group | null>(null)
  const barsRef = useRef<THREE.InstancedMesh | null>(null)
  const dummy = useMemo(() => new THREE.Matrix4(), [])
  const quat = useMemo(() => new THREE.Quaternion(), [])
  const pos = useMemo(() => new THREE.Vector3(), [])
  const scl = useMemo(() => new THREE.Vector3(), [])

  const promptTex = useMemo(
    () =>
      makeGlassCardTexture(240, 96, (ctx) => {
        ctx.fillStyle = '#5ef2ff'
        ctx.font = '600 10px monospace'
        ctx.fillText('AI INTERVIEWER', 16, 24)
        ctx.fillStyle = 'rgba(201,216,245,0.92)'
        ctx.font = '500 12px sans-serif'
        wrapLines(ctx, '“Walk me through the hardest trade-off you made last year.”', 16, 46, 208, 17)
      }),
    [],
  )

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    if (ringGroupRef.current) ringGroupRef.current.rotation.y = t * 0.2
    const mesh = barsRef.current
    if (!mesh) return
    const w = stageWeight(2)
    for (let i = 0; i < 40; i++) {
      const x = (i - 19.5) * 0.085
      const h = 0.06 + Math.abs(Math.sin(t * 3 + i * 0.5) * Math.sin(t * 1.3 + i * 0.17)) * 0.7 * (0.4 + w * 0.6)
      pos.set(x, -1.1 + h / 2, 1.1)
      scl.set(0.035, h, 0.035)
      dummy.compose(pos, quat, scl)
      mesh.setMatrixAt(i, dummy)
    }
    mesh.instanceMatrix.needsUpdate = true
  })

  return (
    <group>
      <gridHelper args={[14, 28, '#2f6bff', '#16307a']} position={[0, -1.32, 0]} />
      <group scale={0.85} position={[0, 0, -0.3]}>
        <HolographicBust speak={1} opacity={0.4 + stageWeight(2) * 0.6} />
      </group>
      <group ref={ringGroupRef} position={[0, -1.3, -0.3]}>
        {[1.3, 1.8, 2.5].map((r) => (
          <mesh key={r} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[r, r + 0.01, 96]} />
            <meshBasicMaterial color="#5ef2ff" transparent opacity={0.3} blending={THREE.AdditiveBlending} />
          </mesh>
        ))}
      </group>
      <instancedMesh ref={barsRef} args={[undefined, undefined, 40]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#5ef2ff" transparent opacity={0.9} blending={THREE.AdditiveBlending} />
      </instancedMesh>
      <mesh position={[-2.6, 0.6, 0.6]} rotation={[0, 0.4, 0]}>
        <planeGeometry args={[1.65, 0.66]} />
        <meshBasicMaterial map={promptTex} transparent depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  )
}

function StageScore() {
  const barsRef = useRef<THREE.Group | null>(null)
  const arcRef = useRef<THREE.Mesh | null>(null)
  const vals = [0.55, 0.8, 0.65, 0.92, 0.72, 0.85, 0.6]

  const { scoreTex, insightTex } = useMemo(() => {
    const sc = document.createElement('canvas')
    sc.width = 256
    sc.height = 192
    const ctx = sc.getContext('2d')
    if (ctx) {
      ctx.fillStyle = '#ffffff'
      ctx.font = '300 72px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('83', 128, 102)
      ctx.fillStyle = '#5ef2ff'
      ctx.font = '600 18px monospace'
      ctx.fillText('SAMPLE SCORE', 128, 138)
    }
    const sT = new THREE.CanvasTexture(sc)
    sT.colorSpace = THREE.SRGBColorSpace

    const iT = makeGlassCardTexture(220, 42, (ic) => {
      ic.fillStyle = '#5ef2ff'
      ic.font = '600 11px monospace'
      ic.fillText('SKILL INSIGHTS · SAMPLE', 16, 25)
    })
    return { scoreTex: sT, insightTex: iT }
  }, [])

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const w = smooth01(stageWeight(3))
    barsRef.current?.children.forEach((child, idx) => {
      const h = Math.max(0.02, vals[idx] * 2.2 * w * (0.96 + Math.sin(t * 1.5 + idx) * 0.04))
      child.scale.y = h
      child.position.y = -1 + h / 2
    })
    if (arcRef.current) arcRef.current.rotation.z = -t * 0.1
  })

  return (
    <group rotation={[0, -0.35, 0]}>
      <mesh position={[0, 0, -0.5]}>
        <planeGeometry args={[6.2, 3.8]} />
        <meshPhysicalMaterial color="#0a1a4a" transparent opacity={0.55} roughness={0.2} metalness={0.4} />
      </mesh>
      <group ref={barsRef} position={[-1.2, 0, 0]}>
        {vals.map((_, idx) => (
          <mesh key={idx} position={[(idx - 3) * 0.55, -1, 0]}>
            <boxGeometry args={[0.32, 1, 0.32]} />
            <meshPhysicalMaterial
              color={idx === 3 ? '#5ef2ff' : '#2f6bff'}
              emissive={idx === 3 ? '#5ef2ff' : '#2f6bff'}
              emissiveIntensity={0.7}
              metalness={0.5}
              roughness={0.2}
            />
          </mesh>
        ))}
      </group>
      <group position={[1.75, 0.3, 0.2]}>
        <mesh>
          <ringGeometry args={[0.8, 0.86, 64]} />
          <meshBasicMaterial color="#16307a" />
        </mesh>
        <mesh ref={arcRef} position={[0, 0, 0.02]}>
          <ringGeometry args={[0.8, 0.88, 64, 1, 0, Math.PI * 1.66]} />
          <meshBasicMaterial color="#5ef2ff" />
        </mesh>
        <mesh position={[0, 0, 0.03]}>
          <planeGeometry args={[1.1, 0.82]} />
          <meshBasicMaterial map={scoreTex} transparent depthWrite={false} />
        </mesh>
      </group>
      <mesh position={[-0.4, 1.4, 0.1]}>
        <planeGeometry args={[1.65, 0.32]} />
        <meshBasicMaterial map={insightTex} transparent depthWrite={false} />
      </mesh>
    </group>
  )
}

function JourneyCameraRig({ mobile }: { mobile: boolean }) {
  const { camera } = useThree()
  const target = useMemo(() => new THREE.Vector3(), [])

  useFrame((_, delta) => {
    const k = 1 - Math.exp(-delta * 2.6)
    const xBase = journeyScrollState.v * 3 * 11
    camera.position.x += (xBase + Math.sin(journeyScrollState.v * 12) * 0.4 - camera.position.x) * k
    camera.position.y += ((mobile ? 0.8 : 0.4) + Math.sin(journeyScrollState.v * 9) * 0.3 - camera.position.y) * k
    camera.position.z = mobile ? 10.5 : 8.2
    target.set(camera.position.x + (mobile ? 0 : 1.3), 0, 0)
    camera.lookAt(target)
  })
  return null
}

export function JourneyScene({ mobile, reduced, active = true }: SceneProps) {
  const offset = mobile ? 0 : 2.1
  return (
    <Canvas
      dpr={[1, mobile ? 1.4 : 1.7]}
      camera={{ position: [0, 0.4, 7.4], fov: 40 }}
      gl={{ antialias: true, alpha: true }}
      frameloop={reduced || !active ? 'demand' : 'always'}
      style={{ position: 'absolute', inset: 0 }}
    >
      <Suspense fallback={null}>
        <ambientLight intensity={0.35} />
        <directionalLight position={[3, 4, 4]} intensity={1.4} color="#c9d8ff" />
        <Environment resolution={64} frames={1}>
          <Lightformer form="rect" intensity={3} color="#8ec5ff" position={[-4, 2, 3]} scale={[6, 3, 1]} />
          <Lightformer form="rect" intensity={2} color="#5ef2ff" position={[4, 0, -3]} scale={[4, 6, 1]} />
        </Environment>
        <group position={[offset, 0, 0]}>
          <StageResume />
        </group>
        <group position={[11 + offset, 0, 0]}>
          <StageNeural />
        </group>
        <group position={[22 + offset, 0, 0]}>
          <StageInterviewer />
        </group>
        <group position={[33 + offset, 0, 0]}>
          <StageScore />
        </group>
        <Particles3D count={mobile ? 300 : 900} radius={26} size={22} flatten={0.25} speed={0.01} />
        <JourneyCameraRig mobile={mobile} />
      </Suspense>
    </Canvas>
  )
}

/* ───────────────────────────── 3. PORTAL 3D SCENE ───────────────────────────── */
const PORTAL_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const PORTAL_FRAG = `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uOpen;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float a = atan(p.y, p.x);
    float open = uOpen;
    float swirl = sin(a * 6.0 + r * 14.0 - uTime * 1.4) * 0.5 + 0.5;
    float swirl2 = sin(a * 3.0 - r * 9.0 + uTime * 0.9) * 0.5 + 0.5;
    float rim = smoothstep(0.98, 0.86, r) * smoothstep(0.45, 0.9, r);
    float inner = smoothstep(0.0, 0.9, r);
    vec3 c1 = vec3(0.18, 0.42, 1.0);
    vec3 c2 = vec3(0.37, 0.95, 1.0);
    vec3 col = mix(c1, c2, swirl * 0.7 + swirl2 * 0.3);
    float edge = smoothstep(open, open - 0.06, r);
    float alpha = (rim * (0.55 + swirl * 0.6) + inner * inner * 0.22 * swirl2 + 0.05) * edge;
    gl_FragColor = vec4(col * (0.55 + rim * 1.2), alpha * 0.75);
  }
`

function PortalCore() {
  const discRef = useRef<THREE.Mesh | null>(null)
  const ringsRef = useRef<THREE.Group | null>(null)
  const shaderMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: PORTAL_VERT,
        fragmentShader: PORTAL_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uOpen: { value: 0 } },
      }),
    [],
  )

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const open = smooth01(portalScrollState.v)
    shaderMat.uniforms.uTime.value = t
    shaderMat.uniforms.uOpen.value = open * 1.02
    ringsRef.current?.children.forEach((child, idx) => {
      child.rotation.z = t * (0.08 + idx * 0.05) * (idx % 2 ? -1 : 1)
      const prog = THREE.MathUtils.clamp(open * 1.4 - idx * 0.12, 0, 1)
      child.scale.setScalar(0.2 + 0.8 * smooth01(prog))
      const mat = (child as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined
      if (mat) mat.opacity = smooth01(prog) * (0.7 - idx * 0.12)
    })
    if (discRef.current) discRef.current.scale.setScalar(0.3 + open * 0.7)
  })

  return (
    <group>
      <mesh ref={discRef} material={shaderMat}>
        <planeGeometry args={[6.8, 6.8]} />
      </mesh>
      <group ref={ringsRef}>
        {[3.2, 3.5, 3.85, 4.4].map((r, idx) => (
          <mesh key={r}>
            <torusGeometry args={[r, 0.012 + (idx === 0 ? 0.03 : 0), 12, 200, idx === 3 ? Math.PI * 1.5 : Math.PI * 2]} />
            <meshBasicMaterial
              color={idx % 2 ? '#8ec5ff' : '#5ef2ff'}
              transparent
              opacity={0.6}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
            />
          </mesh>
        ))}
      </group>
    </group>
  )
}

function PortalVortex({ count }: { count: number }) {
  const ref = useRef<THREE.Points | null>(null)
  const { seed, geo } = useMemo(() => {
    const seeds = Array.from({ length: count }, () => ({
      a: Math.random() * 6.28,
      r: 2 + Math.random() * 7,
      s: 0.15 + Math.random() * 0.4,
      z: (Math.random() - 0.5) * 5,
    }))
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
    return { seed: seeds, geo: g }
  }, [count])

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const open = smooth01(portalScrollState.v)
    const attr = geo.attributes.position as THREE.BufferAttribute
    seed.forEach((item, idx) => {
      const rem = (item.r - t * item.s * (0.6 + open)) % 9
      const rad = rem < 0 ? rem + 9 : rem
      const ang = item.a + (9 - rad) * 0.35 + t * 0.05
      attr.setXYZ(idx, Math.cos(ang) * rad * (0.35 + 0.65 * open), Math.sin(ang) * rad * (0.35 + 0.65 * open), item.z * (rad / 9) - 0.5)
    })
    attr.needsUpdate = true
    if (ref.current) (ref.current.material as THREE.PointsMaterial).opacity = 0.2 + open * 0.75
  })

  return (
    <points ref={ref} geometry={geo}>
      <pointsMaterial
        color="#9fe9ff"
        size={0.045}
        transparent
        opacity={0.3}
        blending={THREE.AdditiveBlending}
        depthWrite={false}
        sizeAttenuation
      />
    </points>
  )
}

function PortalCamera() {
  const { camera } = useThree()
  useFrame(() => {
    const open = smooth01(portalScrollState.v)
    camera.position.z = 9.5 - open * 2.4
    camera.position.y = 0.6 - open * 0.6
    camera.lookAt(0, 0, 0)
  })
  return null
}

export function PortalScene({ mobile, reduced, active = true }: SceneProps) {
  return (
    <Canvas
      dpr={[1, mobile ? 1.4 : 1.7]}
      camera={{ position: [0, 0.6, 9.5], fov: 45 }}
      gl={{ antialias: true, alpha: true }}
      frameloop={reduced || !active ? 'demand' : 'always'}
      style={{ position: 'absolute', inset: 0 }}
    >
      <Suspense fallback={null}>
        <PortalCore />
        <PortalVortex count={mobile ? 500 : 1400} />
        <PortalCamera />
      </Suspense>
    </Canvas>
  )
}
