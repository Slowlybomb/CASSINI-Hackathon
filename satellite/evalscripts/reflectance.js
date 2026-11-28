//VERSION=3
function setup() {
  return {
    input: ['B02', 'B03', 'B04', 'B08', 'B11', 'B12', 'SCL', 'dataMask'],
    output: { bands: 6, sampleType: 'UINT16' },
  };
}

function evaluatePixel(sample) {
  // Keep vegetation, bare soil and water. Zero encodes an unusable pixel.
  if (!sample.dataMask || ![4, 5, 6].includes(sample.SCL)) return [0, 0, 0, 0, 0, 0];
  return [sample.B02, sample.B03, sample.B04, sample.B08, sample.B11, sample.B12]
    .map((band) => band * 10000);
}
