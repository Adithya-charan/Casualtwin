import { events as pointerEvents } from "@react-three/fiber";

type EventsFactory = typeof pointerEvents;

/**
 * react-three-fiber's default pointer-event manager, with a null-safe `connect`.
 *
 * R3F's `<Provider>` connects events to the canvas element in a layout effect. When a page with a <Canvas> is left right after it
 * mounted (a fast click on "Explore Digital Twin" / "Home" / "Launch Command Center"), the element can already be detached, `connect(null)`
 * throws "Cannot read properties of null (reading 'addEventListener')" and the console shows an error from <Provider>. Ignoring a missing
 * element is correct: there is nothing to attach to and the scene is being torn down. Behaviour with a real element is unchanged.
 */
export const safeEvents: EventsFactory = (store) => {
  const manager = pointerEvents(store);
  const connect = manager.connect;
  return { ...manager, connect: (target: HTMLElement) => { if (target) connect?.(target); } };
};
