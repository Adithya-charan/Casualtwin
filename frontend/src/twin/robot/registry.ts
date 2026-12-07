import type * as THREE from "three";

/** Live scene objects shared between the robot, the conveyor products and the browser-test hook. Mutated by components on mount. */
export const sceneRefs: {
  /** the grip-centre marker on the robot's tool (J6) group: the part follows this object while it is carried */
  grip: THREE.Object3D | null;
  /** one mesh per workpiece, indexed by product id */
  products: (THREE.Mesh | null)[];
} = { grip: null, products: [] };
