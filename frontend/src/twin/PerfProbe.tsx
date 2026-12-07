import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { lodStats, usePerfStore, zoneStats } from "../state/perf";
import { useTwinStore } from "../state/stores";

const SOFTWARE = /swiftshader|llvmpipe|software|microsoft basic render|softpipe/i;

/**
 * Measures frame rate/time and renderer counters. Runs outside React rendering: values are pushed
 * to the perf store twice a second and only the (optional) panel subscribes to them.
 */
export function PerfProbe() {
  const { gl, scene, camera } = useThree();
  const acc = useRef({ n: 0, sum: 0, worst: 0, last: performance.now() });

  useFrame(() => {
    const now = performance.now();
    const dt = now - acc.current.last;
    acc.current.last = now;
    acc.current.n += 1;
    acc.current.sum += dt;
    acc.current.worst = Math.max(acc.current.worst, dt);
  });

  useEffect(() => {
    const ctx = gl.getContext();
    const ext = ctx.getExtension("WEBGL_debug_renderer_info");
    const renderer = ext ? String(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : null;
    const vendor = ext ? String(ctx.getParameter(ext.UNMASKED_VENDOR_WEBGL)) : null;
    usePerfStore.getState().set({ renderer, vendor, software: renderer ? SOFTWARE.test(renderer) : false });
    // read-only snapshot for the benchmark script (scripts/bench_render.mjs); nothing in the app uses it
    (window as unknown as { __ctPerf?: () => unknown }).__ctPerf = () => ({
      ...usePerfStore.getState(), lowQuality: useTwinStore.getState().lowQuality, runBench: undefined, set: undefined,
    });

    const runBench = (): void => {
      const st = usePerfStore.getState();
      if (st.benchRunning) return;
      st.set({ benchRunning: true });
      // defer so the "running" state paints first
      window.setTimeout(() => {
        const N = 12;
        const timeIt = (refreshShadow: boolean): number => {
          ctx.finish();
          const t0 = performance.now();
          for (let i = 0; i < N; i++) {
            if (refreshShadow) gl.shadowMap.needsUpdate = true;
            gl.render(scene, camera);
          }
          ctx.finish();
          return (performance.now() - t0) / N;
        };
        timeIt(false); // warm-up
        const steadyMs = timeIt(false);
        const withShadowMs = timeIt(true);
        usePerfStore.getState().set({ bench: { steadyMs, withShadowMs, frames: N, at: Date.now() }, benchRunning: false });
      }, 50);
    };
    usePerfStore.getState().set({ runBench });
    // benchmark helper for scripts/bench_render.mjs: resolves with the same numbers the Performance panel shows
    (window as unknown as { __ctBench?: () => Promise<unknown> }).__ctBench = () =>
      new Promise((resolve) => {
        runBench();
        const id = window.setInterval(() => {
          const st = usePerfStore.getState();
          if (!st.benchRunning && st.bench) { window.clearInterval(id); resolve(st.bench); }
        }, 50);
      });

    const id = window.setInterval(() => {
      const a = acc.current;
      const avg = a.n ? a.sum / a.n : 0;
      const info = gl.info;
      usePerfStore.getState().set({
        fps: avg ? 1000 / avg : 0,
        avgMs: avg,
        worstMs: a.worst,
        calls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        dpr: gl.getPixelRatio(),
        canvas: [gl.domElement.width, gl.domElement.height],
        zonesLoaded: zoneStats.loaded,
        zonesTotal: zoneStats.total,
        detailOn: lodStats.on,
        detailTotal: lodStats.total,
      });
      acc.current = { n: 0, sum: 0, worst: 0, last: performance.now() };
    }, 500);
    return () => {
      window.clearInterval(id);
      usePerfStore.getState().set({ runBench: null });
    };
  }, [gl, scene, camera]);

  return null;
}
