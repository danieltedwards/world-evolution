// Key moments in Earth history. Times in Ma; most deep-time dates are approximate.

export type EventKind = "tectonic" | "life" | "climate" | "impact" | "origin";

export interface EarthEvent {
  t: number;
  title: string;
  text: string;
  kind: EventKind;
}

export const EVENTS: EarthEvent[] = [
  { t: 4540, kind: "origin", title: "Earth forms", text: "Earth accretes from the dust and rock of the young solar nebula." },
  { t: 4510, kind: "impact", title: "Moon-forming impact", text: "A Mars-sized body (often called Theia) is thought to have struck Earth, throwing off debris that became the Moon." },
  { t: 4400, kind: "origin", title: "Oldest known minerals", text: "Zircon crystals from Jack Hills, Australia hint that liquid water and early crust already existed." },
  { t: 4031, kind: "tectonic", title: "Oldest surviving rocks", text: "The Acasta Gneiss of northern Canada — the oldest intact rock found on Earth." },
  { t: 3700, kind: "life", title: "Earliest signs of life", text: "Chemical traces in Greenland's Isua rocks may record early microbes (still debated)." },
  { t: 3480, kind: "life", title: "Stromatolites", text: "Layered mats built by microbes are preserved in the Pilbara of Western Australia." },
  { t: 2400, kind: "climate", title: "Great Oxidation Event", text: "Photosynthetic cyanobacteria flood the atmosphere with oxygen for the first time." },
  { t: 2290, kind: "climate", title: "Huronian glaciation", text: "One of the longest ice ages in Earth's history, possibly a global 'snowball'." },
  { t: 1800, kind: "tectonic", title: "Nuna assembles", text: "Continents gather into the supercontinent Nuna (also called Columbia). The plate model starts here." },
  { t: 1600, kind: "life", title: "Complex cells", text: "Eukaryotes — cells with a nucleus — appear clearly in the fossil record." },
  { t: 1100, kind: "tectonic", title: "Rodinia forms", text: "The supercontinent Rodinia assembles over the next ~200 million years." },
  { t: 750, kind: "tectonic", title: "Rodinia breaks apart", text: "Rifting splits Rodinia, opening new oceans." },
  { t: 717, kind: "climate", title: "Sturtian 'Snowball Earth'", text: "Ice spreads to the equator and the planet freezes over for ~55 million years." },
  { t: 650, kind: "climate", title: "Marinoan 'Snowball Earth'", text: "A second global glaciation ends around 635 million years ago." },
  { t: 575, kind: "life", title: "Ediacaran life", text: "The first large, complex multicellular organisms appear in the oceans." },
  { t: 538.8, kind: "life", title: "Cambrian explosion", text: "Most major animal groups appear in a geological blink of an eye." },
  { t: 520, kind: "tectonic", title: "Gondwana assembled", text: "The southern continents unite as Gondwana." },
  { t: 470, kind: "life", title: "Plants reach land", text: "The first simple land plants spread across the continents." },
  { t: 445, kind: "impact", title: "End-Ordovician extinction", text: "A short, sharp ice age wipes out ~85% of marine species." },
  { t: 375, kind: "life", title: "Fish walk onto land", text: "Tetrapods like Tiktaalik make the move from water to land." },
  { t: 372, kind: "impact", title: "Late Devonian extinction", text: "Reef ecosystems collapse in a series of extinction pulses." },
  { t: 335, kind: "tectonic", title: "Pangaea assembles", text: "Nearly all land joins into one supercontinent, surrounded by the Panthalassa ocean." },
  { t: 300, kind: "climate", title: "Late Paleozoic Ice Age", text: "Ice sheets cover much of southern Gondwana." },
  { t: 251.9, kind: "impact", title: "The Great Dying", text: "The Permian–Triassic extinction, Earth's worst: ~90% of marine species vanish." },
  { t: 233, kind: "life", title: "First dinosaurs", text: "Dinosaurs appear in the Late Triassic." },
  { t: 201.4, kind: "impact", title: "End-Triassic extinction", text: "Massive volcanism as Pangaea starts to rift; dinosaurs rise to dominance afterward." },
  { t: 180, kind: "tectonic", title: "Pangaea splits", text: "Laurasia (north) and Gondwana (south) separate; the central Atlantic opens." },
  { t: 150, kind: "life", title: "Archaeopteryx", text: "Feathered dinosaurs take to the air — the ancestors of birds." },
  { t: 130, kind: "tectonic", title: "South Atlantic opens", text: "South America and Africa begin to pull apart." },
  { t: 125, kind: "life", title: "Flowering plants spread", text: "Angiosperms begin to transform the land." },
  { t: 90, kind: "tectonic", title: "India sets sail", text: "India breaks from Madagascar and races north toward Asia." },
  { t: 66, kind: "impact", title: "Chicxulub impact", text: "An asteroid strikes the Yucatán. Non-avian dinosaurs go extinct; mammals inherit the Earth." },
  { t: 56, kind: "climate", title: "PETM hothouse", text: "A spike of carbon warms the planet by 5–8 °C." },
  { t: 50, kind: "tectonic", title: "India hits Asia", text: "The collision begins raising the Himalaya and the Tibetan Plateau." },
  { t: 34, kind: "climate", title: "Antarctica freezes", text: "A permanent ice sheet forms on Antarctica as the world cools." },
  { t: 7, kind: "life", title: "Human lineage begins", text: "Our ancestors split from the line leading to chimpanzees." },
  { t: 2.7, kind: "tectonic", title: "Panama links the Americas", text: "The Isthmus of Panama closes, reshaping ocean currents." },
  { t: 2.58, kind: "climate", title: "Ice ages begin", text: "Northern ice sheets start to wax and wane in regular cycles." },
  { t: 0.3, kind: "life", title: "Homo sapiens", text: "Anatomically modern humans appear in Africa." },
  { t: 0.021, kind: "climate", title: "Last Glacial Maximum", text: "Ice sheets reach as far south as New York and Berlin; sea level is ~120 m lower." },
  { t: 0.0117, kind: "climate", title: "Holocene begins", text: "The last ice age ends; the stable climate that allowed farming begins." },
];

export const KIND_COLORS: Record<EventKind, string> = {
  tectonic: "#f0a35e",
  life: "#7ad67a",
  climate: "#7cc7ff",
  impact: "#ff6b6b",
  origin: "#d8a6ff",
};
