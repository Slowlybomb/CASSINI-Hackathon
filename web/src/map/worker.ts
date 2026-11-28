// Tells MapLibre where its web worker file is.
//
// MapLibre 6 works out the worker's address at runtime from its own module
// location. Bundlers can't see that, so the file would be missing from builds and
// nothing that needs the worker (basemap tiles, flood, routes) would draw.
// Importing the file's URL makes Vite copy it, in development and in builds.

import { setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

setWorkerUrl(workerUrl);
