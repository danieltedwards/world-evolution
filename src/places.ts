import PLACE_DEFS from "./places.json";
import type { PhotoDef } from "./photos";

// Featured places: a story from deep time to today, and landmarks that appear
// when they were built. Times are in Ma (millions of years ago); human-era dates
// use calendar years via `year()`. Deep-time dates are approximate.

export const PRESENT_YEAR = 2026;
/** Calendar year (negative = BC) -> Ma before present. */
export const year = (y: number) => (PRESENT_YEAR - y) / 1e6;

export interface Chapter {
  t: number;
  title: string;
  text: string;
  photo?: string; // key into public/places/credits.json
}

export interface Landmark {
  name: string;
  lat: number;
  lon: number;
  start: number; // construction begins (calendar year)
  end: number; // completed
  gone?: number; // destroyed (calendar year)
}

export interface Place {
  id: string;
  name: string;
  subtitle: string;
  lat: number;
  lon: number;
  tileDeg: number;
  diorama?: string; // id of a diorama (miniature model through time) for this place
  photos: PhotoDef[];
  chapters: Chapter[];
  landmarks: Landmark[];
}

const STORIES: Record<string, { chapters: Chapter[]; landmarks: Landmark[] }> = {
  agra: {
    chapters: [
      { t: 3300, title: "Ancient Indian crust", text: "The bedrock beneath northern India includes some of the oldest continental crust on Earth, formed over 3 billion years ago." },
      { t: 150, title: "Part of Gondwana", text: "India sits wedged between Africa, Madagascar, Antarctica and Australia in the southern supercontinent Gondwana." },
      { t: 88, title: "India breaks free", text: "India splits from Madagascar and begins one of the fastest continental journeys ever recorded — up to 15–20 cm a year, northward." },
      { t: 66, title: "The Deccan Traps", photo: "agra-deccan", text: "Passing over the Réunion hotspot, India erupts vast lava floods across its west and centre, around the time the asteroid ends the age of dinosaurs." },
      { t: 50, title: "Collision with Asia", photo: "agra-himalaya", text: "India runs into Asia. The crumpling crust begins to raise the Himalaya and the Tibetan Plateau, 500 km north of Agra." },
      { t: 10, title: "The Ganges plain fills", photo: "agra-yamuna", text: "Rivers draining the rising Himalaya dump sediment into the low basin in front of them, building the flat, fertile Indo-Gangetic plain Agra stands on." },
      { t: year(1504), title: "Capital of the Lodi sultans", text: "Sultan Sikandar Lodi makes Agra his capital on the banks of the Yamuna." },
      { t: year(1565), title: "Akbar rebuilds Agra Fort", text: "The Mughal emperor Akbar rebuilds the fort in red sandstone; Agra becomes one of the great cities of the Mughal Empire.", photo: "agra-fort" },
      { t: year(1632), title: "The Taj Mahal begins", text: "Shah Jahan begins a white-marble mausoleum for his wife Mumtaz Mahal, who died in 1631. Around 20,000 workers build it over about two decades.", photo: "agra-shahjahan" },
      { t: year(1653), title: "The Taj Mahal is complete", text: "The tomb, mosque, guest house and gardens are finished. It is now a UNESCO World Heritage Site (1983) visited by millions every year.", photo: "agra-taj" },
    ],
    landmarks: [
      { name: "Agra Fort", lat: 27.1795, lon: 78.0211, start: 1565, end: 1573 },
      { name: "Tomb of I'timād-ud-Daulah", lat: 27.1929, lon: 78.0311, start: 1622, end: 1628 },
      { name: "Taj Mahal", lat: 27.1751, lon: 78.0421, start: 1632, end: 1653 },
    ],
  },
  giza: {
    chapters: [
      { t: 500, title: "Edge of Gondwana", text: "North-east Africa lies on the margin of Gondwana, often flooded by shallow seas." },
      { t: 47, title: "A tropical seabed", text: "Giza is under the warm Tethys Sea. Billions of coin-shaped single-celled nummulites pile up into the limestone the pyramids would later be built from.", photo: "giza-nummulites" },
      { t: 5.9, title: "The Mediterranean dries out", photo: "giza-nile", text: "During the Messinian salinity crisis the Mediterranean nearly evaporates. The Nile cuts a canyon deeper than the Grand Canyon beneath where Cairo now stands." },
      { t: 0.01, title: "The Green Sahara", photo: "giza-sahara", text: "After the last ice age, monsoon rains turn the Sahara into grassland with lakes, hippos and herders. It dries out again about 5,000 years ago, pushing people toward the Nile." },
      { t: year(-2580), title: "The Great Pyramid rises", text: "Pharaoh Khufu's pyramid is built from local limestone and granite from Aswan. At 146 m it is the tallest human-made structure on Earth for nearly 4,000 years.", photo: "giza-pyramid" },
      { t: year(-2500), title: "Khafre's pyramid and the Sphinx", photo: "giza-sphinx", text: "Khafre builds the second pyramid; the Great Sphinx is carved from a limestone outcrop beside his causeway." },
      { t: year(969), title: "Cairo is founded", photo: "giza-cairo", text: "The Fatimid dynasty founds al-Qāhira (Cairo) across the Nile from Giza. The modern city now reaches the pyramids' edge." },
    ],
    landmarks: [
      { name: "Great Pyramid of Khufu", lat: 29.9792, lon: 31.1342, start: -2600, end: -2560 },
      { name: "Pyramid of Khafre", lat: 29.9761, lon: 31.1308, start: -2570, end: -2540 },
      { name: "Great Sphinx", lat: 29.9753, lon: 31.1376, start: -2530, end: -2500 },
      { name: "Al-Azhar Mosque (Fatimid Cairo)", lat: 30.0458, lon: 31.2627, start: 970, end: 972 },
    ],
  },
  rome: {
    chapters: [
      { t: 200, title: "Adria, a sliver of Africa", text: "The crust under much of Italy belongs to Adria, a small plate that broke from Africa and drifts in the Tethys Ocean." },
      { t: 30, title: "The Apennines rise", photo: "rome-apennines", text: "As Adria is squeezed between Africa and Europe, the Alps and then the Apennines begin to rise." },
      { t: 0.6, title: "The Alban Hills volcano", photo: "rome-albano", text: "A large volcano south-east of Rome erupts repeatedly, blanketing the area in tuff — the soft volcanic stone Romans later quarried to build their city." },
      { t: year(-753), title: "Rome is founded", photo: "rome-forum", text: "By legend Romulus founds Rome on the Palatine Hill. Archaeology shows hilltop villages here already." },
      { t: year(-509), title: "The Roman Republic", text: "Romans expel their last king and set up a republic ruled by elected magistrates and the Senate." },
      { t: year(-27), title: "The Roman Empire", text: "Augustus becomes the first emperor. Rome grows to around a million people, the largest city in the world." },
      { t: year(80), title: "The Colosseum opens", text: "Built in about ten years, the amphitheatre seats around 50,000 spectators for games and spectacles.", photo: "rome-colosseum" },
      { t: year(125), title: "The Pantheon", text: "Hadrian's Pantheon is completed. Its unreinforced concrete dome is still the largest of its kind in the world.", photo: "rome-pantheon" },
      { t: year(476), title: "The Western Empire falls", text: "The last western emperor is deposed. Rome shrinks, but remains the centre of the Catholic Church." },
      { t: year(1626), title: "St Peter's Basilica", photo: "rome-stpeters", text: "After 120 years of work by Bramante, Michelangelo and others, the new St Peter's Basilica is consecrated." },
    ],
    landmarks: [
      { name: "Roman Forum", lat: 41.8925, lon: 12.4853, start: -600, end: -500 },
      { name: "Colosseum", lat: 41.8902, lon: 12.4922, start: 70, end: 80 },
      { name: "Pantheon", lat: 41.8986, lon: 12.4769, start: 113, end: 125 },
      { name: "St Peter's Basilica", lat: 41.9022, lon: 12.4539, start: 1506, end: 1626 },
    ],
  },
  "grand-canyon": {
    chapters: [
      { t: 1750, title: "The canyon's floor is born", text: "The Vishnu Basement Rocks — now at the bottom of the canyon — form as volcanic island arcs collide with the young North American continent.", photo: "gc-vishnu" },
      { t: 1100, title: "Rifts and the Grand Canyon Supergroup", photo: "gc-unconformity", text: "Rifting lays down tilted layers of sediment and lava, later mostly eroded away (the 'Great Unconformity')." },
      { t: 510, title: "The sea floods in", text: "Cambrian seas spread across the continent, depositing the Tapeats Sandstone and the layers above it." },
      { t: 340, title: "The Redwall Limestone", photo: "gc-redwall", text: "A warm, shallow sea full of crinoids and corals lays down the canyon's prominent red-stained cliff." },
      { t: 275, title: "Desert dunes", photo: "gc-coconino", text: "Pangaea's dry interior covers the area in sand dunes, now the cross-bedded Coconino Sandstone." },
      { t: 270, title: "The Kaibab Limestone", photo: "gc-kaibab", text: "One last sea deposits the cream-coloured limestone that forms today's canyon rim." },
      { t: 70, title: "The Colorado Plateau lifts", text: "Mountain-building (the Laramide orogeny) raises the whole region more than 2 km while keeping its layers flat." },
      { t: 6, title: "The Colorado River cuts down", text: "Most of the canyon is carved in the last 5–6 million years as the river drains to the newly opened Gulf of California.", photo: "gc-canyon" },
      { t: year(1250), title: "Ancestral Puebloans", text: "Farming communities live on the rims and in the canyon; the Havasupai, Hualapai, Hopi, Navajo and others hold it sacred." },
      { t: year(1919), title: "A national park", text: "The Grand Canyon becomes a U.S. National Park; it is now a UNESCO World Heritage Site." },
    ],
    landmarks: [
      { name: "El Tovar Hotel", lat: 36.0577, lon: -112.1376, start: 1903, end: 1905 },
      { name: "Desert View Watchtower", lat: 36.0441, lon: -111.8263, start: 1932, end: 1932 },
    ],
  },
  everest: {
    chapters: [
      { t: 470, title: "A seabed at the top of the world", text: "The limestone now forming Everest's summit is laid down on the floor of a warm sea, full of trilobites and crinoids.", photo: "everest-seabed" },
      { t: 150, title: "Gondwana's northern shore", text: "These rocks sit on the northern edge of India, then part of Gondwana, facing the Tethys Ocean." },
      { t: 50, title: "India meets Asia", photo: "everest-himalaya", text: "The Tethys closes as India collides with Asia. Seabed sediments are scraped off, folded and stacked into mountains." },
      { t: 20, title: "The Himalaya soar", photo: "everest-himalaya", text: "Thrust faults stack slice upon slice of crust. The high Himalaya and Tibetan Plateau grow toward their present heights." },
      { t: 0.0, title: "Still rising", text: "India still pushes north about 4–5 cm a year. Everest (8,849 m) rises a few millimetres a year, roughly balanced by erosion and earthquakes.", photo: "everest-peak" },
      { t: year(1953), title: "First ascent", photo: "everest-peak", text: "Tenzing Norgay and Edmund Hillary reach the summit on 29 May 1953 — standing on 470-million-year-old seabed." },
    ],
    landmarks: [
      { name: "Tengboche Monastery", lat: 27.8363, lon: 86.7646, start: 1916, end: 1923 },
      { name: "Summit, first climbed", lat: 27.9881, lon: 86.925, start: 1953, end: 1953 },
    ],
  },
  "new-york": {
    chapters: [
      { t: 450, title: "Manhattan's bedrock forms", photo: "ny-schist", text: "Seafloor muds are squeezed and heated as a chain of volcanic islands collides with North America, forming the Manhattan Schist - the hard rock that later holds up Manhattan's skyscrapers." },
      { t: 300, title: "Mountains as high as the Himalaya", text: "As Pangaea assembles, the Appalachian mountains rise to Himalayan heights; they have been wearing down ever since." },
      { t: 200, title: "Pangaea splits", photo: "ny-palisades", text: "As the Atlantic begins to open, molten rock pushes into the crust here and cools into the Palisades cliffs across the Hudson." },
      { t: 0.021, title: "Under the ice", text: "At the peak of the last ice age, the ice sheet reaches Staten Island. The rubble it leaves at its edge becomes Long Island, and the coast lies some 100 km further out." },
      { t: year(1609), title: "Mannahatta", text: "Henry Hudson sails into the harbour. The island is Mannahatta, home of the Lenape - forests, streams, marshes and hills." },
      { t: year(1625), title: "New Amsterdam", photo: "ny-amsterdam", text: "The Dutch West India Company builds Fort Amsterdam at the island's tip. In 1653 a wooden wall is built across the island - today's Wall Street." },
      { t: year(1664), title: "New York", text: "English warships take the town without a fight and rename it New York." },
      { t: year(1811), title: "The grid", text: "The Commissioners' Plan lays out the famous street grid for the rest of Manhattan." },
      { t: year(1883), title: "The Brooklyn Bridge", photo: "ny-bridge", text: "The world's longest suspension bridge links Manhattan and Brooklyn." },
      { t: year(1913), title: "The race for the sky", text: "The Woolworth Building becomes the world's tallest; Lower Manhattan fills with skyscrapers, followed by Midtown's Empire State Building in 1931." },
      { t: year(2001), title: "September 11", text: "Terrorist attacks destroy the World Trade Center towers; 2,753 people are killed in New York." },
      { t: year(2014), title: "One World Trade Center", photo: "ny-owtc", text: "The new tower opens at 541 m (1,776 ft), the tallest building in the Western Hemisphere." },
    ],
    landmarks: [
      { name: "Fort Amsterdam", lat: 40.704, lon: -74.0137, start: 1625, end: 1626, gone: 1790 },
      { name: "Brooklyn Bridge", lat: 40.7061, lon: -73.9969, start: 1869, end: 1883 },
      { name: "Woolworth Building", lat: 40.7124, lon: -74.0083, start: 1910, end: 1913 },
      { name: "Empire State Building", lat: 40.7484, lon: -73.9857, start: 1930, end: 1931 },
      { name: "Statue of Liberty", lat: 40.6892, lon: -74.0445, start: 1875, end: 1886 },
      { name: "Twin Towers", lat: 40.7112, lon: -74.0134, start: 1968, end: 1973, gone: 2001 },
      { name: "One World Trade Center", lat: 40.7130, lon: -74.0132, start: 2006, end: 2014 },
    ],
  },
  "mexico-city": {
    chapters: [
      { t: 250, title: "Pangaea's western edge", text: "The crust beneath central Mexico is assembled along the Pacific margin of Pangaea." },
      { t: 66, title: "Chicxulub", text: "An asteroid about 10 km wide strikes the Yucatán, 1,100 km east of here, ending the age of dinosaurs.", photo: "mx-chicxulub" },
      { t: 20, title: "The volcanic belt", photo: "mx-popo", text: "Subduction of the Pacific seafloor builds the Trans-Mexican Volcanic Belt; its highest peaks, Popocatépetl and Iztaccíhuatl, ring the valley." },
      { t: 0.6, title: "A lake without an outlet", photo: "mx-texcoco", text: "Lava flows close the Valley of Mexico's drainage, trapping water in a chain of shallow lakes including Lake Texcoco." },
      { t: year(200), title: "Teotihuacan", text: "Teotihuacan, 40 km north-east, is one of the largest cities in the world, with perhaps 100,000 people around the Pyramid of the Sun.", photo: "mx-teotihuacan" },
      { t: year(1325), title: "Tenochtitlan is founded", text: "The Mexica (Aztecs) found their capital on an island in Lake Texcoco, linked to shore by causeways.", photo: "mx-tenochtitlan" },
      { t: year(1521), title: "Conquest", photo: "mx-templo", text: "Spanish forces and their Indigenous allies capture Tenochtitlan. Mexico City is built on its ruins and the lakes are gradually drained." },
      { t: year(1900), title: "A sinking city", photo: "mx-cathedral", text: "Pumping groundwater from the old lakebed makes the city sink — in places by tens of centimetres a year." },
    ],
    landmarks: [
      { name: "Pyramid of the Sun (Teotihuacan)", lat: 19.6925, lon: -98.8438, start: 100, end: 200 },
      { name: "Templo Mayor", lat: 19.4346, lon: -99.1314, start: 1325, end: 1487, gone: 1521 },
      { name: "Metropolitan Cathedral", lat: 19.4344, lon: -99.1332, start: 1573, end: 1813 },
    ],
  },
};

export const PLACES: Place[] = (PLACE_DEFS as Omit<Place, "chapters" | "landmarks">[]).map((d) => ({
  ...d,
  chapters: [...STORIES[d.id].chapters].sort((a, b) => b.t - a.t),
  landmarks: STORIES[d.id].landmarks,
}));

/** State of a landmark at time t (Ma): not yet begun, under construction, standing or gone. */
export function landmarkState(l: Landmark, t: number): "none" | "building" | "built" | "gone" {
  if (t > year(l.start)) return "none";
  if (l.gone !== undefined && t <= year(l.gone)) return "gone";
  if (t > year(l.end)) return "building";
  return "built";
}
