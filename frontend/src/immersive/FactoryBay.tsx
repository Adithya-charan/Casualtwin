import { Instance, Instances } from "@react-three/drei";
import { useMemo } from "react";
import * as THREE from "three";

/** World units are metres. The machine sits at the origin; the bay is 24 m x 18 m x 8 m. */
export const BAY = { halfX: 12, halfZ: 9, height: 8 };
/** Axis-aligned footprints (x0, z0, x1, z1) the walk mode treats as solid. */
export const OBSTACLES: [number, number, number, number][] = [
  [-1.6, -0.6, 1.6, 0.6], // machine + plinth
  [1.2, -1.55, 2.9, 0.15], // CNC machining centre
  [2.8, -1.7, 3.7, -0.8], // robot base and its reach pedestal
  [-4.9, 3.0, -3.1, 4.0], // control desk
  [6.2, -4.9, 8.0, -3.1], // background machine A
  [-8.0, -5.4, -6.2, -3.4], // background machine B
  [-0.9, -8.0, 1.0, -6.0], // background machine C
];

function concreteTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const g = c.getContext("2d");
  if (g) {
    g.fillStyle = "#2b2e33";
    g.fillRect(0, 0, 512, 512);
    // deterministic speckle + soft blotches: wear without randomness between reloads
    let s = 7;
    const rnd = (): number => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 160; i++) {
      g.fillStyle = `rgba(${rnd() > 0.5 ? "255,255,255" : "0,0,0"},${0.015 + rnd() * 0.035})`;
      g.beginPath();
      g.arc(rnd() * 512, rnd() * 512, 8 + rnd() * 46, 0, Math.PI * 2);
      g.fill();
    }
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = `rgba(0,0,0,${rnd() * 0.12})`;
      g.fillRect(rnd() * 512, rnd() * 512, 1 + rnd() * 2, 1 + rnd() * 2);
    }
    g.strokeStyle = "rgba(0,0,0,0.35)"; // saw-cut expansion joints
    g.lineWidth = 2;
    g.strokeRect(0, 0, 512, 512);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 8);
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const COLUMNS: [number, number][] = [-10, -5, 0, 5, 10].flatMap((x) => ([-8.2, 8.2] as const).map((z) => [x, z] as [number, number]));

function Floor() {
  const map = useMemo(concreteTexture, []);
  const mark = "#a39645"; // desaturated safety yellow
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[BAY.halfX * 2, BAY.halfZ * 2]} />
        <meshStandardMaterial map={map} roughness={0.82} metalness={0.04} />
      </mesh>
      {/* machine plinth */}
      <mesh position={[0, 0.04, 0]} receiveShadow castShadow>
        <boxGeometry args={[3.3, 0.08, 1.3]} />
        <meshStandardMaterial color="#383c42" roughness={0.9} />
      </mesh>
      {/* floor markings: exclusion zone + walkway lines */}
      {(
        [
          [0, -2.35, 5.4, 0.08],
          [0, 2.35, 5.4, 0.08],
          [-2.7, 0, 0.08, 4.7],
          [2.7, 0, 0.08, 4.7],
        ] as [number, number, number, number][]
      ).map(([x, z, w, d], i) => (
        <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[x, 0.003, z]}>
          <planeGeometry args={[w, d]} />
          <meshStandardMaterial color={mark} roughness={0.7} />
        </mesh>
      ))}
      {[-5.5, 5.5].map((z) => (
        <mesh key={z} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.003, z]}>
          <planeGeometry args={[BAY.halfX * 2 - 1, 0.12]} />
          <meshStandardMaterial color="#d8d8d2" roughness={0.75} />
        </mesh>
      ))}
    </group>
  );
}

function Structure() {
  const beamsX = [-8.2, 0, 8.2];
  return (
    <group>
      <Instances limit={COLUMNS.length} castShadow receiveShadow>
        <boxGeometry args={[0.42, BAY.height, 0.42]} />
        <meshStandardMaterial color="#555b63" metalness={0.5} roughness={0.55} />
        {COLUMNS.map(([x, z]) => (
          <Instance key={`${x}-${z}`} position={[x, BAY.height / 2, z]} />
        ))}
      </Instances>
      {/* roof trusses: top chord, bottom chord, diagonals */}
      {beamsX.map((z) => (
        <group key={z} position={[0, 0, z]}>
          <mesh position={[0, BAY.height - 0.15, 0]} castShadow>
            <boxGeometry args={[BAY.halfX * 2, 0.3, 0.24]} />
            <meshStandardMaterial color="#4b5158" metalness={0.5} roughness={0.55} />
          </mesh>
          <mesh position={[0, BAY.height - 1.5, 0]}>
            <boxGeometry args={[BAY.halfX * 2, 0.16, 0.16]} />
            <meshStandardMaterial color="#4b5158" metalness={0.5} roughness={0.55} />
          </mesh>
          <Instances limit={24}>
            <boxGeometry args={[0.07, 1.9, 0.07]} />
            <meshStandardMaterial color="#4b5158" metalness={0.5} roughness={0.6} />
            {Array.from({ length: 24 }, (_, i) => (
              <Instance key={i} position={[-BAY.halfX + 0.5 + i, BAY.height - 0.8, 0]} rotation={[0, 0, i % 2 ? 0.7 : -0.7]} />
            ))}
          </Instances>
        </group>
      ))}
      {/* purlins */}
      <Instances limit={9}>
        <boxGeometry args={[0.14, 0.14, BAY.halfZ * 2]} />
        <meshStandardMaterial color="#42484f" metalness={0.5} roughness={0.6} />
        {Array.from({ length: 9 }, (_, i) => (
          <Instance key={i} position={[-10 + i * 2.5, BAY.height - 0.35, 0]} />
        ))}
      </Instances>
      {/* back wall: corrugated cladding */}
      <Instances limit={96}>
        <boxGeometry args={[0.24, BAY.height - 1, 0.08]} />
        <meshStandardMaterial color="#2c3036" metalness={0.4} roughness={0.7} />
        {Array.from({ length: 96 }, (_, i) => (
          <Instance key={i} position={[-BAY.halfX + 0.125 + i * 0.25, (BAY.height - 1) / 2 + 0.5, -BAY.halfZ]} />
        ))}
      </Instances>
      <mesh position={[0, BAY.height / 2, -BAY.halfZ - 0.06]}>
        <planeGeometry args={[BAY.halfX * 2, BAY.height]} />
        <meshStandardMaterial color="#1c1f24" roughness={0.9} />
      </mesh>
    </group>
  );
}

function Railings() {
  const posts = useMemo(() => {
    const out: [number, number][] = [];
    for (let x = -2.5; x <= 2.51; x += 0.9) out.push([x, -1.9], [x, 1.9]);
    for (let z = -1.0; z <= 1.01; z += 0.95) out.push([-2.5, z], [2.5, z]);
    return out;
  }, []);
  return (
    <group>
      <Instances limit={posts.length}>
        <boxGeometry args={[0.045, 1.05, 0.045]} />
        <meshStandardMaterial color="#9a8f48" metalness={0.4} roughness={0.5} />
        {posts.map(([x, z]) => (
          <Instance key={`${x}-${z}`} position={[x, 0.525, z]} />
        ))}
      </Instances>
      {[0.55, 1.0].map((y) => (
        <group key={y}>
          {[-1.9, 1.9].map((z) => (
            <mesh key={z} position={[0, y, z]}>
              <boxGeometry args={[5.05, 0.035, 0.035]} />
              <meshStandardMaterial color="#9a8f48" metalness={0.4} roughness={0.5} />
            </mesh>
          ))}
          {[-2.5, 2.5].map((x) => (
            <mesh key={x} position={[x, y, 0]}>
              <boxGeometry args={[0.035, 0.035, 3.8]} />
              <meshStandardMaterial color="#9a8f48" metalness={0.4} roughness={0.5} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

function CableTrays() {
  return (
    <group>
      <mesh position={[0, 5.6, -2.5]}>
        <boxGeometry args={[BAY.halfX * 2, 0.08, 0.5]} />
        <meshStandardMaterial color="#6b7078" metalness={0.6} roughness={0.5} />
      </mesh>
      <mesh position={[0, 5.68, -2.5]}>
        <boxGeometry args={[BAY.halfX * 2, 0.05, 0.3]} />
        <meshStandardMaterial color="#17191d" roughness={0.9} />
      </mesh>
      {/* drop from tray to the machine */}
      <mesh position={[-1.0, 2.8, -0.9]}>
        <cylinderGeometry args={[0.03, 0.03, 5.6, 8]} />
        <meshStandardMaterial color="#17191d" roughness={0.8} />
      </mesh>
    </group>
  );
}

function Lamps() {
  const spots: [number, number][] = [[-6, -3], [0, -3], [6, -3], [-6, 3], [0, 3], [6, 3]];
  return (
    <group>
      {spots.map(([x, z]) => (
        <group key={`${x}-${z}`} position={[x, BAY.height - 1.6, z]}>
          <mesh>
            <boxGeometry args={[1.6, 0.12, 0.35]} />
            <meshStandardMaterial color="#d9d3c2" emissive="#ffe8bd" emissiveIntensity={2.2} />
          </mesh>
          <mesh position={[0, 0.5, 0]}>
            <cylinderGeometry args={[0.01, 0.01, 1.0, 4]} />
            <meshStandardMaterial color="#222" />
          </mesh>
        </group>
      ))}
      {/* warm pools of light on the floor (no shadows: cheap) */}
      <pointLight position={[-2, 5.4, 0]} intensity={34} distance={11} color="#ffd9a3" decay={2} />
      <pointLight position={[3, 5.4, 1.5]} intensity={26} distance={10} color="#ffe0b5" decay={2} />
      <pointLight position={[0, 3.4, -6]} intensity={12} distance={9} color="#a9c4ff" decay={2} />
    </group>
  );
}

function ControlDesk() {
  return (
    <group position={[-4, 0, 3.5]} rotation={[0, 0.35, 0]}>
      <mesh position={[0, 0.5, 0]} castShadow>
        <boxGeometry args={[1.7, 1.0, 0.7]} />
        <meshStandardMaterial color="#3a3f46" metalness={0.4} roughness={0.5} />
      </mesh>
      <mesh position={[0, 1.05, -0.12]} rotation={[-0.55, 0, 0]}>
        <boxGeometry args={[1.5, 0.05, 0.6]} />
        <meshStandardMaterial color="#1b1d21" roughness={0.6} />
      </mesh>
      <mesh position={[0, 1.07, -0.115]} rotation={[-0.55, 0, 0]}>
        <planeGeometry args={[1.38, 0.5]} />
        <meshStandardMaterial color="#10161d" emissive="#355275" emissiveIntensity={0.55} />
      </mesh>
    </group>
  );
}

/** Three idle neighbours for scale and context. Only the main machine is live. */
function BackgroundMachines() {
  const defs: { p: [number, number, number]; r: number }[] = [
    { p: [7.1, 0, -4], r: 0.2 },
    { p: [-7.1, 0, -4.4], r: -0.3 },
    { p: [0, 0, -7], r: 0 },
  ];
  return (
    <group>
      {defs.map((d, i) => (
        <group key={i} position={d.p} rotation={[0, d.r, 0]}>
          <mesh position={[0, 0.65, 0]} castShadow receiveShadow>
            <boxGeometry args={[1.7, 1.3, 1.0]} />
            <meshStandardMaterial color="#3b4047" metalness={0.45} roughness={0.55} />
          </mesh>
          <mesh position={[0, 1.55, 0]} castShadow>
            <cylinderGeometry args={[0.34, 0.34, 0.6, 24]} />
            <meshStandardMaterial color="#59606a" metalness={0.7} roughness={0.4} />
          </mesh>
          <mesh position={[0.9, 0.9, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.08, 0.08, 0.5, 12]} />
            <meshStandardMaterial color="#8d949c" metalness={0.8} roughness={0.35} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export function FactoryBay() {
  return (
    <group>
      <Floor />
      <Structure />
      <Railings />
      <CableTrays />
      <Lamps />
      <ControlDesk />
      <BackgroundMachines />
    </group>
  );
}

/** Shared light rig (physically plausible: warm key from above, cool fill, studio environment). */
export const SCENE_BG = "#0d0f13";
