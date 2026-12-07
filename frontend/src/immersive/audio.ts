import { useEffect, useRef } from "react";
import { liveValues } from "../twin/source";
import { useSimStore } from "../state/stores";

/** Optional spatial-ish audio: motor hum follows rpm, alarm tone while an incident is open. Off by default. */
export function useMachineAudio(enabled: boolean): void {
  const ctx = useRef<AudioContext | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const ac = new AudioContext();
    ctx.current = ac;
    const hum = ac.createOscillator();
    const humGain = ac.createGain();
    hum.type = "sawtooth";
    humGain.gain.value = 0.015;
    hum.connect(humGain).connect(ac.destination);
    hum.start();
    const alarm = ac.createOscillator();
    const alarmGain = ac.createGain();
    alarm.type = "square";
    alarm.frequency.value = 880;
    alarmGain.gain.value = 0;
    alarm.connect(alarmGain).connect(ac.destination);
    alarm.start();
    const id = window.setInterval(() => {
      const rpm = liveValues()?.rpm ?? 1500;
      hum.frequency.setTargetAtTime(40 + (rpm / 1500) * 38, ac.currentTime, 0.2);
      const incident = useSimStore.getState().status?.incident;
      const beat = Math.floor(performance.now() / 500) % 2 === 0;
      alarmGain.gain.setTargetAtTime(incident && beat ? 0.012 : 0, ac.currentTime, 0.02);
    }, 100);
    return () => {
      window.clearInterval(id);
      void ac.close();
    };
  }, [enabled]);
}
