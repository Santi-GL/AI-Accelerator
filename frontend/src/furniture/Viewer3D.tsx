import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

export type Design = {
  overall: { width_cm: number; height_cm: number; depth_cm: number }
  parts: { name: string; group: string; size_cm: number[]; position_cm: number[] }[]
}

// Interactive 3D view: drag to rotate, wheel to zoom, right-drag to pan.
export default function Viewer3D({ design, color }: { design: Design; color: string }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const width = el.clientWidth || 600
    const height = 420

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#f2f2f4')
    const camera = new THREE.PerspectiveCamera(40, width / height, 1, 5000)
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(width, height)
    el.appendChild(renderer.domElement)

    scene.add(new THREE.HemisphereLight(0xffffff, 0x888899, 1.1))
    const sun = new THREE.DirectionalLight(0xffffff, 1.4)
    sun.position.set(300, 500, 400)
    scene.add(sun)

    const { width_cm: W, height_cm: H, depth_cm: D } = design.overall
    const span = Math.max(W, H, D)
    const floor = new THREE.GridHelper(span * 3, 30, 0x999999, 0xcccccc)
    scene.add(floor)

    const base = new THREE.Color(color)
    const tone: Record<string, THREE.Color> = {
      carcass: base,
      front: base.clone().offsetHSL(0, 0, 0.04),
      top: base.clone().offsetHSL(0, 0, -0.05),
      legs: new THREE.Color('#555a60'),
      hardware: new THREE.Color('#2b2d31'),
    }
    const geometries: THREE.BufferGeometry[] = []
    const materials: THREE.Material[] = []
    for (const p of design.parts) {
      const [w, h, d] = p.size_cm
      const geo = new THREE.BoxGeometry(w, h, d)
      const mat = new THREE.MeshStandardMaterial({ color: tone[p.group] ?? base, roughness: 0.7, metalness: p.group === 'legs' || p.group === 'hardware' ? 0.5 : 0.05 })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.set(p.position_cm[0], p.position_cm[1], p.position_cm[2])
      scene.add(mesh)
      const edgeGeo = new THREE.EdgesGeometry(geo)
      const edgeMat = new THREE.LineBasicMaterial({ color: 0x222222 })
      const edges = new THREE.LineSegments(edgeGeo, edgeMat)
      edges.position.copy(mesh.position)
      scene.add(edges)
      geometries.push(geo, edgeGeo)
      materials.push(mat, edgeMat)
    }

    const target = new THREE.Vector3(0, H / 2, 0)
    camera.position.set(span * 1.3, span * 0.9 + H / 2, span * 1.6)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.copy(target)
    controls.enableDamping = true
    controls.update()

    let frame = 0
    const loop = () => {
      controls.update()
      renderer.render(scene, camera)
      frame = requestAnimationFrame(loop)
    }
    loop()

    const onResize = () => {
      const w = el.clientWidth || width
      camera.aspect = w / height
      camera.updateProjectionMatrix()
      renderer.setSize(w, height)
    }
    window.addEventListener('resize', onResize)

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', onResize)
      controls.dispose()
      geometries.forEach((g) => g.dispose())
      materials.forEach((m) => m.dispose())
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [design, color])

  return (
    <div>
      <div ref={ref} style={{ width: '100%', height: 420, borderRadius: 6, overflow: 'hidden', touchAction: 'none' }} aria-label="Vista 3D del diseño" role="img" />
      <p style={{ fontSize: 12, color: '#888', margin: '4px 0 0' }}>
        Arrastra para girar · rueda para acercar · {design.overall.width_cm}×{design.overall.height_cm}×{design.overall.depth_cm} cm (orientativo)
      </p>
    </div>
  )
}
