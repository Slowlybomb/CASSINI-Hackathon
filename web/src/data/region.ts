// The area the dashboard covers: the Dnipro from the Zaporizhzhia nuclear power
// plant (Enerhodar) to the Black Sea, where the Kakhovka dam breach of June 2023
// drained the reservoir and flooded the river below the dam.
//
// The flood outline itself comes from the SAOL server (floods/fetch.py loads it).

export const REGION = {
  name: 'Kakhovka dam breach',
  /** [west, south, east, north] */
  bounds: [31.45, 46.25, 34.8, 47.65] as [number, number, number, number],
};
