import type { DioramaDef } from "./diorama";

// Diorama definitions. Each sets its own year range (in its data), events for the slider,
// and optionally a stretched slider for places with thousands of years of history.

// "urban" (when each district was built up) now comes with the data (meta.json).
export const DIORAMAS: Record<string, DioramaDef> = {
  nyc: {
    id: "nyc",
    title: "Manhattan",
    base: import.meta.env.BASE_URL + "dioramas/nyc/",
    // start from the harbour, looking north up the island (metres; x east, z south)
    view: { target: [0, 0, 4200], camera: [-5200, 7200, 17500] },
    // Manhattan's axis: from the Battery (x -4,383 m, 8,813 m south of the origin) to Inwood, ~0.45 m east per metre north
    axis: [-4383, -8813, 0.45],
    // census and colonial counts for Manhattan (New York County)
    population: [
      [1626, 270], [1656, 1000], [1664, 1500], [1698, 4937], [1712, 5840], [1723, 7248], [1737, 10664],
      [1756, 13046], [1771, 21863], [1786, 23614], [1790, 33131], [1800, 60515], [1810, 96373],
      [1820, 123706], [1830, 202589], [1840, 312710], [1850, 515547], [1860, 813669], [1870, 942292],
      [1880, 1164673], [1890, 1441216], [1900, 1850093], [1910, 2331542], [1920, 2284103], [1930, 1867312],
      [1940, 1889924], [1950, 1960101], [1960, 1698281], [1970, 1539233], [1980, 1428285], [1990, 1487536],
      [2000, 1537195], [2010, 1585873], [2020, 1694251], [2026, 1700000],
    ],
    eras: [
      [1600, "Mannahatta - Lenape homeland"], [1624, "New Amsterdam"], [1664, "English colony"],
      [1783, "Early America"], [1811, "The grid and the port"], [1860, "Industrial city"],
      [1900, "Age of skyscrapers"], [1945, "Postwar city"], [2000, "Today's city"],
    ],
    // ship lanes ([lat, lon] waypoints): the Hudson, the East River and the Upper Bay
    lanes: [
      [[40.694, -74.026], [40.712, -74.021], [40.745, -74.013], [40.790, -73.985], [40.835, -73.962], [40.875, -73.937]],
      [[40.698, -74.002], [40.705, -73.985], [40.718, -73.971], [40.745, -73.964], [40.770, -73.946]],
      [[40.692, -74.028], [40.697, -74.012], [40.694, -73.998], [40.692, -73.990]],
    ],
    events: [
      { year: 1609, title: "Mannahatta", text: "Henry Hudson sails into the harbour. The island is the forested home of the Lenape." },
      { year: 1625, title: "Fort Amsterdam", text: "The Dutch build a fort at the island's tip; the town of New Amsterdam grows around it." },
      { year: 1653, title: "The wall", text: "A wooden palisade is built across the island against attack - it gives Wall Street its name." },
      { year: 1664, title: "New York", text: "The English take the town without a fight and rename it New York." },
      { year: 1698, title: "Trinity Church", text: "The first Trinity Church rises on Broadway. It burns in the Great Fire of 1776." },
      { year: 1790, title: "Landfill", text: "Merchants push the shoreline out into the rivers with landfill to build new wharves; Pearl Street was once the East River shore." },
      { year: 1835, title: "The Great Fire", text: "A fire destroys some 700 buildings, wiping out most of what was left of Dutch New York." },
      { year: 1908, title: "Singer Building", text: "Briefly the world's tallest building. It is demolished in 1968 - still the tallest building ever torn down by its owners." },
      { year: 1913, title: "Woolworth Building", text: "The 'Cathedral of Commerce' becomes the world's tallest building." },
      { year: 1930, title: "Skyscraper boom", text: "40 Wall Street and other towers turn Lower Manhattan into a forest of skyscrapers." },
      { year: 1973, title: "Twin Towers", text: "The World Trade Center opens. Earth dug for its foundations helps build Battery Park City on new land in the Hudson." },
      { year: 2001, title: "September 11", text: "The Twin Towers are destroyed in terrorist attacks." },
      { year: 2014, title: "One World Trade Center", text: "The new 541 m tower opens beside the 9/11 Memorial pools." },
    ],
  },
};
