import fiveWayOdd from './five-way-odd.json';
import fiveWay from './five-way.json';
import fourWay from './four-way.json';
import sixWay from './six-way.json';
import threeWay from './three-way.json';
import twoJunctions from './two-junctions.json';

/** The practice layouts, in the order they appear in the menu. */
export const layoutFiles: { name: string; data: unknown }[] = [
  { name: 'Six-way (level 5)', data: sixWay },
  { name: 'Five-way star', data: fiveWay },
  { name: 'Funny five-way', data: fiveWayOdd },
  { name: 'Crooked four-way', data: fourWay },
  { name: 'Three-way fork', data: threeWay },
  { name: 'Two junctions', data: twoJunctions },
];
