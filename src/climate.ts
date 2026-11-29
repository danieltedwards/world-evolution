// A deliberately simple, data-informed "climate look" for the globe.
//
// * Ice: the paleolatitude poleward of which ice sheets / sea ice appear.
//   - Last 5.3 Myr: driven by the LR04 benthic d18O stack (global ice volume),
//     so the Pleistocene glacial cycles pulse on screen.
//   - Earlier: keyframes for the major known glaciations.
// * Vegetation: land is barren rock until plants colonise it (~470–360 Ma).
// * Surface era: molten Hadean, greenish iron-rich Archean seas, then blue oceans.

export interface Climate {
  iceNorth: number; // degrees latitude; 90 = no ice
  iceSouth: number;
  vegetation: number; // 0 barren .. 1 fully vegetated
  lava: number; // 0..1 molten surface
  archean: number; // 0..1 iron-rich green ocean / hazy sky
  hypothetical: number; // 0 = plate model, 1 = beyond the model
  seaLevel: number; // metres relative to today (ice-age shorelines); 0 before 5.3 Ma
}

// [time Ma, north ice latitude, south ice latitude]; linearly interpolated.
const ICE_KEYS: [number, number, number][] = [
  [5.4, 90, 66],
  [14, 90, 66],
  [33.5, 90, 70],
  [34.5, 90, 90],
  [255, 90, 90],
  [262, 90, 62],
  [300, 75, 50],
  [335, 90, 58],
  [345, 90, 90],
  [442, 90, 90],
  [443.5, 90, 58],
  [445.5, 90, 58],
  [447, 90, 90],
  [633, 90, 90],
  [635, 0, 0],
  [650, 0, 0],
  [652, 90, 90],
  [658, 90, 90],
  [660, 0, 0],
  [717, 0, 0],
  [719, 90, 90],
  [2280, 90, 90],
  [2300, 35, 35],
  [2420, 35, 35],
  [2440, 90, 90],
  [99999, 90, 90],
];

function interpKeys(t: number): [number, number] {
  for (let i = 1; i < ICE_KEYS.length; i++) {
    const [t1, n1, s1] = ICE_KEYS[i];
    if (t <= t1) {
      const [t0, n0, s0] = ICE_KEYS[i - 1];
      const a = (t - t0) / (t1 - t0);
      return [n0 + (n1 - n0) * a, s0 + (s1 - s0) * a];
    }
  }
  return [90, 90];
}

const lerp = (a: number, b: number, x: number) => a + (b - a) * x;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function lr04At(lr: { ka: number[]; d18o: number[] }, ka: number): number {
  const xs = lr.ka;
  let lo = 0, hi = xs.length - 1;
  if (ka <= xs[0]) return lr.d18o[0];
  if (ka >= xs[hi]) return lr.d18o[hi];
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (xs[m] <= ka) lo = m; else hi = m;
  }
  const a = (ka - xs[lo]) / (xs[hi] - xs[lo]);
  return lerp(lr.d18o[lo], lr.d18o[hi], a);
}

export function climateAt(t: number, lr: { ka: number[]; d18o: number[] }, modelMax: number): Climate {
  let iceN: number, iceS: number;
  let seaLevel = 0;
  if (t <= 5.32) {
    const d = lr04At(lr, t * 1000);
    // ~120 m lower at the Last Glacial Maximum (d18O ~5.0) than today (3.23)
    seaLevel = Math.min(25, Math.max(-130, (-(d - 3.23) / 1.77) * 120));
    // Present ~3.2‰ -> Greenland-sized cap; Last Glacial Maximum ~5.0‰ -> ice to ~45°N.
    iceN = d <= 2.9 ? 90 : d <= 3.23 ? lerp(90, 72, (d - 2.9) / 0.33) : lerp(72, 45, (d - 3.23) / 1.77);
    iceS = Math.min(68, Math.max(55, 65 - (d - 3.23) * 4.5));
  } else {
    [iceN, iceS] = interpKeys(t);
  }
  return {
    iceNorth: iceN,
    iceSouth: iceS,
    vegetation: t > 470 ? 0 : t < 360 ? 1 : 1 - (t - 360) / 110,
    lava: clamp01((t - 4380) / 120),
    archean: clamp01((t - 2350) / 150),
    hypothetical: clamp01((t - modelMax) / 150),
    seaLevel,
  };
}
