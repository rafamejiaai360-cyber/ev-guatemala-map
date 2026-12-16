import type { Scene } from './types';

export type TScene = Scene & { i: number; start: number };
export const timeline = (scenes: Scene[]): TScene[] => {
  let acc = 0;
  return scenes.map((s, i) => { const o = { ...s, i, start: acc }; acc += s.dur; return o; });
};
export const totalSeconds = (scenes: Scene[]) => scenes.reduce((a, s) => a + s.dur, 0);
export const sceneAt = (sc: TScene[], t: number) => sc.find((s) => t < s.start + s.dur) || sc[sc.length - 1];
