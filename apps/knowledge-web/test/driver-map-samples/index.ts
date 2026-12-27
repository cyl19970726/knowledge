// Two samples to compare layouts with, and a rooftop one with more questions, pages and dates than the contract's demo.
import { buildHome, type Sample } from './build.ts';
import { cityCycling } from './city-cycling.ts';
import { rooftopGardens } from './rooftop-gardens.ts';
import { townBookshop } from './town-bookshop.ts';

export const syntheticHomes: Record<string, Sample> = {
  'rooftop-gardens': await buildHome(rooftopGardens),
  'town-bookshop': await buildHome(townBookshop),
  'city-cycling': await buildHome(cityCycling),
};
