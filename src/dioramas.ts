import type { DioramaDef } from "./diorama";

// Diorama definitions. Each sets its own year range (in its data), events for the slider,
// and optionally a stretched slider for places with thousands of years of history.

export const DIORAMAS: Record<string, DioramaDef> = {
  nyc: {
    id: "nyc",
    title: "Lower Manhattan",
    data: import.meta.env.BASE_URL + "dioramas/nyc.json",
    // roughly when each part of the island was first built up (metres north of City Hall Park, year)
    urban: [[-1440, 1650], [-720, 1670], [-280, 1710], [170, 1760], [720, 1800], [1380, 1825], [1880, 1835]],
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
