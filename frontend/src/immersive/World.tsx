import { Environment, Lightformer } from "@react-three/drei";
import type * as THREE from "three";
import { ContextScene } from "../twin/context/ContextScene";
import { IndustrialMachine } from "../twin/IndustrialMachine";
import { LabelScaleContext } from "../twin/source";
import { FactoryBay, SCENE_BG } from "./FactoryBay";

/** The machine is modelled at 6 units; 0.45 makes it about 2.7 m long, real scale in the bay. */
export const MACHINE_SCALE = 0.45;

export function Lights({ shadows = true }: { shadows?: boolean }) {
  return (
    <>
      <color attach="background" args={[SCENE_BG]} />
      <fog attach="fog" args={[SCENE_BG, 14, 42]} />
      <ambientLight intensity={0.22} />
      <directionalLight
        position={[3, 7.5, 2]}
        intensity={1.1}
        color="#ffe6c4"
        castShadow={shadows}
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-5}
        shadow-camera-right={5}
        shadow-camera-top={5}
        shadow-camera-bottom={-5}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[-5, 3, -4]} intensity={0.28} color="#9db8ff" />
      {/* procedural studio environment: no HDR download, works offline */}
      <Environment resolution={128} frames={1}>
        <Lightformer form="rect" intensity={1.6} position={[0, 6, 0]} scale={[10, 5, 1]} rotation-x={Math.PI / 2} />
        <Lightformer form="rect" intensity={0.9} position={[-6, 2, 3]} scale={[4, 3, 1]} rotation-y={Math.PI / 2} />
        <Lightformer form="rect" intensity={0.7} position={[6, 2, -3]} scale={[4, 3, 1]} rotation-y={-Math.PI / 2} />
      </Environment>
    </>
  );
}

/** Factory bay with the live machine at real scale; shared by the landing stage and /twin. */
export function World({ shadows = true, machineRef, labelScale = MACHINE_SCALE }: { shadows?: boolean; machineRef?: React.RefObject<THREE.Group>; labelScale?: number }) {
  return (
    <>
      <Lights shadows={shadows} />
      <FactoryBay />
      <group ref={machineRef} scale={MACHINE_SCALE} position={[-0.18, 0.08, 0]}>
        <LabelScaleContext.Provider value={labelScale}>
          <IndustrialMachine />
        </LabelScaleContext.Provider>
      </group>
      {/* the production cell (input conveyor, robot arm, CNC, inspection, output conveyor, reject bin): the SAME components, state and
          simulation as the dashboard's 3D view, in the machine's coordinate frame so both share one layout */}
      <group scale={MACHINE_SCALE} position={[-0.18, 0.08, 0]}>
        <ContextScene lineOnly />
      </group>
    </>
  );
}
