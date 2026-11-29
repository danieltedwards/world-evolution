// Short write-ups for the geologic time units shown on the timeline.
// Keys match Unit.name in geotime.ts. Dates of events are approximate.

export interface PeriodInfo {
  summary: string;
  climate?: string;
  life?: string;
  geography?: string;
}

export const PERIOD_INFO: Record<string, PeriodInfo> = {
  // ---------------------------------------------------------------- eons
  Hadean: {
    summary: "Earth's fiery first half-billion years. The planet formed, was struck by the impact that made the Moon, and slowly cooled enough for oceans to condense.",
    climate: "A molten surface at first, then a steamy world under a thick CO₂ atmosphere.",
    life: "None known.",
    geography: "Almost no rock survives from this time — only tiny zircon crystals in younger rocks.",
  },
  Archean: {
    summary: "The first continents appear as small volcanic islands and cratons, and life begins in the oceans.",
    climate: "No free oxygen in the air. The faint young Sun was ~25% dimmer, yet greenhouse gases kept Earth mostly ice-free.",
    life: "Single-celled microbes; stromatolite mats built by bacteria from ~3.5 billion years ago.",
    geography: "Scattered cratons — the cores of today's continents — begin to form.",
  },
  Proterozoic: {
    summary: "The 'age of earlier life': oxygen floods the air, supercontinents assemble and break apart, and complex cells and the first animals appear.",
    climate: "From the Great Oxidation Event to two global 'Snowball Earth' glaciations.",
    life: "Eukaryotes (cells with a nucleus), algae, and finally the strange Ediacaran animals.",
    geography: "The supercontinents Nuna and Rodinia form and break up.",
  },
  Phanerozoic: {
    summary: "The 'age of visible life' — the last 539 million years, from the Cambrian explosion to today.",
    climate: "Swings between hothouse and icehouse worlds.",
    life: "Animals, plants, dinosaurs, mammals and humans; five mass extinctions.",
    geography: "Gondwana, then Pangaea, then the break-up that produced today's continents.",
  },

  // ---------------------------------------------------------------- eras
  Eoarchean: { summary: "The oldest intact rocks (the Acasta Gneiss, Canada) and possible first chemical traces of life." },
  Paleoarchean: { summary: "Microbial mats build the first stromatolites; the oldest widely accepted fossils date from here." },
  Mesoarchean: { summary: "Early cratons grow; some of the first evidence for photosynthesis and possibly a small early supercontinent." },
  Neoarchean: { summary: "Large cratons stabilise and oxygen-producing cyanobacteria spread, setting up the Great Oxidation Event." },
  Paleoproterozoic: {
    summary: "Oxygen accumulates in the atmosphere for the first time, causing the Huronian glaciation, and the supercontinent Nuna (Columbia) assembles.",
    life: "Bacteria and archaea; the first eukaryotes probably appear near its end.",
  },
  Mesoproterozoic: {
    summary: "Sometimes called the 'Boring Billion' because climate and oxygen stayed so stable. Nuna breaks up and Rodinia assembles.",
    life: "Eukaryotes diversify; the first sexually reproducing organisms and red algae.",
  },
  Neoproterozoic: {
    summary: "Rodinia breaks apart, Earth freezes over in two Snowball Earth events, and the first animals evolve.",
    life: "Ediacaran biota — soft-bodied animals unlike anything alive today.",
  },
  Paleozoic: {
    summary: "The 'age of ancient life': from the Cambrian explosion to the assembly of Pangaea and the Great Dying.",
    climate: "Mostly warm, with ice ages in the Late Ordovician and Late Carboniferous–Permian.",
    life: "Trilobites, fish, the first land plants, insects, amphibians and reptiles.",
    geography: "Gondwana in the south; continents collide to form Pangaea.",
  },
  Mesozoic: {
    summary: "The 'age of reptiles' — dinosaurs rule the land while Pangaea splits apart.",
    climate: "A greenhouse world with little or no polar ice and high sea levels.",
    life: "Dinosaurs, pterosaurs, marine reptiles, the first mammals, birds and flowering plants.",
    geography: "Pangaea rifts; the Atlantic opens.",
  },
  Cenozoic: {
    summary: "The 'age of mammals', from the dinosaurs' extinction to today.",
    climate: "A long cooling from the PETM hothouse to today's ice ages.",
    life: "Mammals and birds diversify; grasslands spread; humans evolve.",
    geography: "India hits Asia, the Alps and Himalaya rise, and the Americas join at Panama.",
  },

  // ---------------------------------------------------------------- Precambrian periods
  Siderian: { summary: "Named for iron: the Great Oxidation Event rusts the oceans' dissolved iron into banded iron formations." },
  Rhyacian: { summary: "Huge volumes of granite intrude the crust; the Bushveld complex of South Africa forms." },
  Orosirian: { summary: "Mountain-building everywhere as continents collide to form the supercontinent Nuna. The Vredefort and Sudbury impacts strike." },
  Statherian: { summary: "Nuna is complete; continents stabilise. Early eukaryote fossils appear." },
  Calymmian: { summary: "Platform sediments cover the stable continents of Nuna as it begins to break apart." },
  Ectasian: { summary: "Continental platforms keep expanding; the first red algae (Bangiomorpha) appear." },
  Stenian: { summary: "Narrow mountain belts (the Grenville orogeny) weld continents together into Rodinia." },
  Tonian: { summary: "Rodinia starts to rift apart; early animals may have evolved by its end." },
  Cryogenian: {
    summary: "The coldest time in Earth's history: ice reaches the equator in the Sturtian and Marinoan 'Snowball Earth' glaciations.",
    climate: "Global glaciations lasting millions of years.",
  },
  Ediacaran: {
    summary: "After the ice, the first large, complex organisms appear — frond-like and quilted creatures of the Ediacaran biota.",
    life: "Dickinsonia, Charnia and other soft-bodied animals.",
  },

  // ---------------------------------------------------------------- Phanerozoic periods
  Cambrian: {
    summary: "The Cambrian explosion: nearly all major animal groups appear in about 20 million years.",
    climate: "Warm, with high sea levels flooding the continents.",
    life: "Trilobites, the first animals with eyes and hard shells, early chordates. Land is still bare.",
    geography: "Gondwana dominates the south; Laurentia, Baltica and Siberia are separate.",
  },
  Ordovician: {
    summary: "Marine life diversifies enormously, then a sudden ice age causes the first of the 'Big Five' mass extinctions.",
    climate: "Warm, then a sharp glaciation centred on Gondwana near the South Pole.",
    life: "Reefs, nautiloids, the first fish with jaws (late), and the first simple land plants.",
  },
  Silurian: {
    summary: "Life recovers; vascular plants and the first animals (arthropods) move onto land.",
    climate: "Warm and stable after the Ordovician ice age.",
    life: "Jawed fish, sea scorpions, Cooksonia — the first upright land plant.",
    geography: "Laurentia and Baltica collide, raising the Caledonian mountains.",
  },
  Devonian: {
    summary: "The 'age of fishes'. Forests spread across the land and four-legged animals crawl out of the water.",
    climate: "Hot; spreading forests draw down CO₂ and may have driven the Late Devonian extinction.",
    life: "Armoured placoderms, sharks, lobe-finned fish, tetrapods like Tiktaalik, the first trees and seeds.",
  },
  Carboniferous: {
    summary: "Vast coal swamps of giant club mosses and ferns. Oxygen levels peak and insects grow huge.",
    climate: "Ice sheets grow over southern Gondwana in the Late Paleozoic Ice Age.",
    life: "Giant dragonflies (Meganeura), amphibians, and the first reptiles with amniotic eggs.",
    geography: "Gondwana and Laurussia collide to begin forming Pangaea.",
  },
  Permian: {
    summary: "Pangaea is complete and its interior dries out. It ends with the Great Dying, the worst mass extinction ever.",
    climate: "From ice age to hothouse; Siberian Traps volcanism triggers extreme warming at the end.",
    life: "Synapsids (ancestors of mammals) such as Dimetrodon dominate land.",
    geography: "Almost all land in one supercontinent, surrounded by the Panthalassa ocean.",
  },
  Triassic: {
    summary: "Life rebuilds after the Great Dying. The first dinosaurs, mammals and pterosaurs appear.",
    climate: "Hot and dry, with a huge monsoon over Pangaea.",
    life: "Early dinosaurs, ichthyosaurs, the first true mammals (small and nocturnal).",
    geography: "Pangaea begins to rift; it ends with the End-Triassic extinction.",
  },
  Jurassic: {
    summary: "Dinosaurs dominate: giant sauropods, Allosaurus and Stegosaurus. Pangaea splits into Laurasia and Gondwana.",
    climate: "Warm and humid, no polar ice, high sea levels.",
    life: "Sauropods, the first birds (Archaeopteryx), conifer and cycad forests.",
    geography: "The central Atlantic opens between North America and Africa.",
  },
  Cretaceous: {
    summary: "Flowering plants spread, T. rex and Triceratops roam, and an asteroid ends the age of dinosaurs.",
    climate: "A hothouse with the highest sea levels of the last 500 million years; an inland sea splits North America.",
    life: "Tyrannosaurs, horned dinosaurs, mosasaurs, flowering plants and bees.",
    geography: "South Atlantic opens; India breaks away and heads north.",
  },
  Paleogene: {
    summary: "Mammals inherit the Earth after the dinosaurs and rapidly evolve into whales, primates, horses and more.",
    climate: "The PETM hothouse, then long cooling; Antarctica freezes at the Eocene–Oligocene boundary.",
    life: "Early primates, the first whales, grasses begin to spread.",
    geography: "India collides with Asia; Australia separates from Antarctica.",
  },
  Neogene: {
    summary: "Modern mammals, grasslands and the ancestors of humans appear as the world cools.",
    climate: "Cooling and drying; the Mediterranean briefly dries out; ice grows in the north near its end.",
    life: "Apes spread; the human lineage splits from chimpanzees; grazing mammals thrive.",
    geography: "The Himalaya and Alps rise; Panama joins the Americas.",
  },
  Quaternary: {
    summary: "The ice ages, and the rise of humans.",
    climate: "Ice sheets advance and retreat in ~100,000-year cycles; sea level swings by over 100 m.",
    life: "Mammoths and other megafauna; Homo sapiens spreads around the world.",
  },

  // ---------------------------------------------------------------- Cenozoic epochs
  Paleocene: { summary: "Recovery after the asteroid. Forests cover the world and mammals begin to grow larger." },
  Eocene: { summary: "Starts with the PETM hothouse — palm trees in the Arctic. The first whales, horses and primates." },
  Oligocene: { summary: "Antarctica freezes and the world cools; grasslands spread and many mammals grow large." },
  Miocene: { summary: "Warm, then cooling. Kelp forests, grasslands, apes in Africa and Eurasia; the Himalaya rise." },
  Pliocene: { summary: "Slightly warmer than today. Panama links the Americas; early hominins walk upright in Africa." },
  Pleistocene: { summary: "Repeated ice ages. Mammoths, sabre-tooth cats, and humans spread out of Africa." },
  Holocene: { summary: "Our current warm interglacial — the time of farming, cities, writing and everything since." },
};

/** Info for a unit; falls back to a sensible line from its parent. */
export function infoFor(name: string, parentName?: string): PeriodInfo {
  return PERIOD_INFO[name] ?? {
    summary: parentName ? `A subdivision of the ${parentName}.` : "",
  };
}
