// International Chronostratigraphic Chart (ICS, v2023/09) — boundaries in Ma, official colours.
// Earth's formation (4540 Ma) is used as the start of the Hadean.

export interface Unit {
  name: string;
  start: number; // Ma (older)
  end: number; // Ma (younger)
  color: string;
  level: 0 | 1 | 2 | 3; // eon, era, period, epoch
}

const U = (level: Unit["level"], name: string, start: number, end: number, color: string): Unit => ({
  name, start, end, color, level,
});

export const EARTH_AGE = 4540;

export const UNITS: Unit[] = [
  // Eons
  U(0, "Hadean", 4540, 4031, "#AE027E"),
  U(0, "Archean", 4031, 2500, "#F0047F"),
  U(0, "Proterozoic", 2500, 538.8, "#F73563"),
  U(0, "Phanerozoic", 538.8, 0, "#9AD9DD"),
  // Eras
  U(1, "Hadean", 4540, 4031, "#AE027E"),
  U(1, "Eoarchean", 4031, 3600, "#DA037F"),
  U(1, "Paleoarchean", 3600, 3200, "#F444A9"),
  U(1, "Mesoarchean", 3200, 2800, "#F768A9"),
  U(1, "Neoarchean", 2800, 2500, "#F99BC1"),
  U(1, "Paleoproterozoic", 2500, 1600, "#F74370"),
  U(1, "Mesoproterozoic", 1600, 1000, "#FDB462"),
  U(1, "Neoproterozoic", 1000, 538.8, "#FEB342"),
  U(1, "Paleozoic", 538.8, 251.902, "#99C08D"),
  U(1, "Mesozoic", 251.902, 66, "#67C5CA"),
  U(1, "Cenozoic", 66, 0, "#F2F91D"),
  // Periods
  U(2, "Siderian", 2500, 2300, "#F74F7C"),
  U(2, "Rhyacian", 2300, 2050, "#F75B89"),
  U(2, "Orosirian", 2050, 1800, "#F76898"),
  U(2, "Statherian", 1800, 1600, "#F875A7"),
  U(2, "Calymmian", 1600, 1400, "#FDC07A"),
  U(2, "Ectasian", 1400, 1200, "#FDCC8A"),
  U(2, "Stenian", 1200, 1000, "#FED99A"),
  U(2, "Tonian", 1000, 720, "#FEBF4E"),
  U(2, "Cryogenian", 720, 635, "#FECC5C"),
  U(2, "Ediacaran", 635, 538.8, "#FED96A"),
  U(2, "Cambrian", 538.8, 486.85, "#7FA056"),
  U(2, "Ordovician", 486.85, 443.8, "#009270"),
  U(2, "Silurian", 443.8, 419.2, "#B3E1B6"),
  U(2, "Devonian", 419.2, 358.9, "#CB8C37"),
  U(2, "Carboniferous", 358.9, 298.9, "#67A599"),
  U(2, "Permian", 298.9, 251.902, "#F04028"),
  U(2, "Triassic", 251.902, 201.4, "#812B92"),
  U(2, "Jurassic", 201.4, 145, "#34B2C9"),
  U(2, "Cretaceous", 145, 66, "#7FC64E"),
  U(2, "Paleogene", 66, 23.03, "#FD9A52"),
  U(2, "Neogene", 23.03, 2.58, "#FFE619"),
  U(2, "Quaternary", 2.58, 0, "#F9F97F"),
  // Epochs
  U(3, "Terreneuvian", 538.8, 521, "#8CB06C"),
  U(3, "Cambrian Series 2", 521, 509, "#99C078"),
  U(3, "Miaolingian", 509, 497, "#A6C583"),
  U(3, "Furongian", 497, 486.85, "#B3E095"),
  U(3, "Early Ordovician", 486.85, 471.3, "#1A9D6F"),
  U(3, "Middle Ordovician", 471.3, 458.2, "#4DB47E"),
  U(3, "Late Ordovician", 458.2, 443.8, "#7FCA93"),
  U(3, "Llandovery", 443.8, 433.4, "#99D7B3"),
  U(3, "Wenlock", 433.4, 427.4, "#B3E1C2"),
  U(3, "Ludlow", 427.4, 423.0, "#BFE6CF"),
  U(3, "Pridoli", 423.0, 419.2, "#E6F5E1"),
  U(3, "Early Devonian", 419.2, 393.3, "#E5AC4D"),
  U(3, "Middle Devonian", 393.3, 382.7, "#F1C868"),
  U(3, "Late Devonian", 382.7, 358.9, "#F1E19D"),
  U(3, "Mississippian", 358.9, 323.2, "#678F66"),
  U(3, "Pennsylvanian", 323.2, 298.9, "#99C2B5"),
  U(3, "Cisuralian", 298.9, 273.01, "#EF5845"),
  U(3, "Guadalupian", 273.01, 259.51, "#FB745C"),
  U(3, "Lopingian", 259.51, 251.902, "#FBA794"),
  U(3, "Early Triassic", 251.902, 247.2, "#983999"),
  U(3, "Middle Triassic", 247.2, 237, "#B168B1"),
  U(3, "Late Triassic", 237, 201.4, "#BD8CC3"),
  U(3, "Early Jurassic", 201.4, 174.7, "#42AED0"),
  U(3, "Middle Jurassic", 174.7, 161.5, "#80CFD8"),
  U(3, "Late Jurassic", 161.5, 145, "#B3E3EE"),
  U(3, "Early Cretaceous", 145, 100.5, "#8CCD57"),
  U(3, "Late Cretaceous", 100.5, 66, "#A6D84A"),
  U(3, "Paleocene", 66, 56, "#FDA75F"),
  U(3, "Eocene", 56, 33.9, "#FDB46C"),
  U(3, "Oligocene", 33.9, 23.03, "#FEC07A"),
  U(3, "Miocene", 23.03, 5.333, "#FFFF00"),
  U(3, "Pliocene", 5.333, 2.58, "#FFFF99"),
  U(3, "Pleistocene", 2.58, 0.0117, "#FFF2AE"),
  U(3, "Holocene", 0.0117, 0, "#FEF2E0"),
];

/** Units containing time t, from eon down to the finest available level. */
export function unitsAt(t: number): Unit[] {
  const out: Unit[] = [];
  for (let level = 0; level <= 3; level++) {
    const u = UNITS.find((x) => x.level === level && t <= x.start && t >= x.end);
    if (u && !(out.length && out[out.length - 1].name === u.name)) out.push(u);
  }
  return out;
}

export interface Supercontinent {
  name: string;
  start: number;
  end: number;
  note: string;
}

export const SUPERCONTINENTS: Supercontinent[] = [
  { name: "Nuna (Columbia)", start: 1800, end: 1350, note: "Early supercontinent assembled ~1.8–1.6 Ga" },
  { name: "Rodinia", start: 1100, end: 750, note: "Assembled ~1.1–0.9 Ga, rifted apart ~750 Ma" },
  { name: "Gondwana", start: 550, end: 180, note: "Southern supercontinent: Africa, South America, Antarctica, India, Australia" },
  { name: "Pangaea", start: 335, end: 175, note: "Nearly all land joined in one supercontinent" },
];

/** Human-friendly label for a time in Ma. */
export function formatTime(t: number, precise = true): string {
  if (t <= 0) return "Present day";
  const years = t * 1e6;
  if (t >= 1000) return `${(t / 1000).toFixed(precise ? 3 : 2).replace(/\.?0+$/, "")} billion years ago`;
  if (t >= 1) return `${t.toFixed(precise ? (t >= 100 ? 1 : 2) : 0).replace(/\.0+$/, "")} million years ago`;
  if (years >= 10000) return `${Math.round(years / 100) / 10} thousand years ago`.replace(/\.0 /, " ");
  return `${Math.round(years).toLocaleString()} years ago`;
}

/** Compact axis label. `step` (Ma) sets how many decimals are needed to tell ticks apart. */
export function formatTick(t: number, step = 0): string {
  if (t <= 0) return "Now";
  const fmt = (v: number, unitStep: number, suffix: string) => {
    const dec = unitStep > 0 ? Math.min(6, Math.max(0, -Math.floor(Math.log10(unitStep) + 1e-9))) : 3;
    return `${unitStep > 0 ? v.toFixed(dec) : +v.toFixed(3)} ${suffix}`;
  };
  if (t >= 1000 && (step === 0 || step >= 10)) return fmt(t / 1000, step / 1000, "Ga");
  if (t >= 1) return fmt(t, step, "Ma");
  const y = t * 1e6;
  if (y >= 1000 && (step === 0 || step * 1e6 >= 1)) return fmt(y / 1000, (step * 1e6) / 1000, "ka");
  return `${Math.round(y).toLocaleString()} yr`;
}
