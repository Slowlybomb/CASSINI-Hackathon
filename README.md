# SAOL — Space-enabled Crisis Response and Civil Resilience

<!-- cSpell:words Kinéis -->

The [Copernicus imagery downloader](satellite/README.md) retrieves Sentinel-1 radar and Sentinel-2 true-colour imagery for local analysis.

> Emergency intelligence and evacuation planning when terrestrial communication networks fail.

**Project:** CASSINI Hackathon 2026 — Space-enabled crisis response and civil resilience  
**Status:** Hackathon prototype / proposed architecture

## Team

| Team member | Role or background | Project work |
| --- | --- | --- |
| Brandon | Hardware | Hardware |
| Ady | AI and ML engineer | Earth observation hazard models (fire, flood) and data pipeline |
| Hleb | Computer science | Flutter app, offline map, and iPhone integration |
| Emin | Computer science | Flood scenario, route data, map attribution, and demo walkthrough |
| Elizabeth Wallace | Mechanical engineer, strong in math | |
| Hasmina Juthy | Business | Business |
| Mohammad Shafi Mujahed |Computer Science| Satellite APIs |
| Chiara | Software engineering and AI/ML enthusiast | Business and Project Architecture |

The team has eight members. The [mobile app plan](app/PLAN.md) has the detailed handoff between Hleb and Emin.

## Overview

SAOL is a disaster-response system that combines ground-based environmental monitoring, satellite IoT communication, Earth observation and risk-aware routing to help emergency services and civilians respond to natural disasters.

The system assumes that internet and cellular infrastructure may be unavailable inside an affected region. Ground monitoring stations collect environmental measurements and transmit compact reports through Kinéis satellites to a backend outside the disaster zone. The backend combines these reports with Copernicus Earth observation data to identify hazards, estimate their progression and calculate lower-risk evacuation routes to designated refuge areas.

The initial prototype focuses on flooding and potential forest fire detection. Earthquakes and conflict-related civilian infrastructure disruption are possible future use cases.

## Problem statement

- Satellite imagery provides wide geographical coverage. Refreshed when changes are detected.
- Ground conditions can change between satellite observations.
- Conventional internet and cellular networks may fail during a crisis.
- Standard navigation systems may not account for damaged roads, dynamic hazards or uncertainty.
- Emergency services need timely, geographically referenced observations to support decisions.

SAOL addresses these problems by combining complementary ground and space observations rather than relying on a single source of information.

## Project objectives

- **Map hazards:** Combine local sensor readings with Earth observation data to build a clearer picture of flooding and potential forest fires.
- **Support evacuation planning:** Identify lower-risk routes to designated refuge areas using current hazard information.
- **Maintain resilience:** Design for use when internet and cellular networks are unavailable, while making clear which data paths are live and which are simulated.

## System architecture

The diagram below is the source of truth for the intended system architecture. The environmental monitoring station collects light, temperature and water observations and sends them over Bluetooth to the civilian-owned Emergency Communicator. The communicator uses an ESP32 or Arduino Uno with the available Kinéis KIM1 v1.3 module to transmit reports via satellite when the service is configured and tested.

```mermaid
flowchart TD
    subgraph Field[Disaster zone - no terrestrial internet]
        S[Environmental monitoring: light, temperature and water observations. Hardware that collects data on critical infrastructure such as bridges. Has its own transmitter.] 
        M[Civilian-owned microcontroller / Emergency Communicator: ESP32 or Arduino Uno with Kinéis KIM1 v1.3 satellite transmitter]
        S -->|Bluetooth| M
        M --> SAT
    end
    SAT[Kinéis satellite network]
    SAT --> API[Kinéis ground infrastructure and API]
    subgraph Remote[Remote processing - internet available]
        API --> I[Telemetry ingestion]
        EO[Copernicus Earth observation]
        W[Historical events and environmental data]
        I --> F[Data fusion]
        EO --> F
        W --> F
        F --> P[Hazard mapping and prediction]
        P --> R[Risk-aware routing]
        O[Road network and designated shelters] --> R
        P --> D[Emergency management dashboard]
        R --> D
    end
    D -. Future separate delivery channel .-> C[Offline civilian navigation and alerts]
    C -. Future return route to civilian .-> M
```

Bluetooth connects the environmental monitoring station to the Emergency Communicator; the communicator is the satellite uplink. Do not describe a message as satellite-delivered unless it has actually been sent and received through Kinéis.

## Demonstration data flow

1. Read water-presence and light measurements at the field station.
2. Send readings from the environmental monitoring station to the Emergency Communicator over Bluetooth.
3. Forward reports through the Kinéis KIM1 v1.3 satellite link when configured and available; clearly label any simulated or unverified delivery.
4. Combine ground readings with relevant Copernicus Earth observation data.
5. Display hazard information and calculate lower-risk routes to designated refuge areas.
6. Show the source and time of observations so users can distinguish sensor readings from Earth observation data and estimates.

## Offline resilience

Offline civilian use is a confirmed system requirement. The design should support access to locally available maps and route information when terrestrial networks are unavailable. The prototype should state what works without a connection and what depends on new data reaching the backend.

Bluetooth is the local link between the environmental monitoring station and the Emergency Communicator; it does not itself provide remote connectivity. The Kinéis module provides the intended satellite uplink, while any live delivery must be identified as implemented only after it has been tested. A route is decision support, not a guarantee of safety, and must not replace official emergency instructions.

## CASSINI tools and resources

The CASSINI Hackathon tools page lists the following resources for participants. Their availability does not mean SAOL has already integrated them.

| Resource | Potential use in SAOL |
| --- | --- |
| Copernicus Data Space Ecosystem | Discover, process and download Earth observation data. |
| Jupyter notebooks | Explore data and prototype processing workflows. |
| Hackathon cloud infrastructure | Use the virtual storage and computing resources offered for the event. |
| Kinéis satellite connectivity | Test satellite IoT communication, subject to event access and integration. |
| FlyPix AI | Explore image analysis for satellite, aerial or drone imagery. |
| ESA APEx Algorithm Catalogue | Find ready-to-use Earth observation algorithms. |
| CASSINI GitHub repository | Review code shared by previous hackathon participants. |

The [emergency management dashboard](web/README.md) for authorities is a React and TypeScript web app. It shows the observed flood and AI estimates, steps through a flood forecast timeline (the AI forecast for each frame after the dam breach, then the water observed, simulated from the final survey), and authorities use it to record incidents and refuges and to text the team. The [SAOL server](server/README.md), Node.js and SQLite, stores those and serves them to the phone app; [server/RUNNING.md](server/RUNNING.md) explains how to run it. The observed flood is loaded into the server by the [flood fetcher](floods/README.md). The dashboard also replays the Oleshky Sands forest fire of the same day: a spread forecast from the ignition point, built from Sentinel-2 fuel, ERA5 wind and humidity and Ady's `fire_s2` and risk models, set against the burn scar seen by Sentinel-2 and the EFFIS outline ([fire replay](fires/README.md)). To present over the internet, see [Presenting over ngrok](web/README.md#presenting-over-ngrok). The civilian iPhone app uses Flutter and MapLibre. It syncs refuges and incidents from the server, is told about changes instantly while online, and keeps the last data and saved maps available offline. See the [mobile app workspace](app/README.md) for setup and its implementation plan.

The [machine learning folder](ml/README.md) holds the hazard-detection models. They take Copernicus Sentinel-2 imagery and produce burned-area and flooded-land estimates as GeoTIFF and GeoJSON. The folder also holds the Copernicus data pipeline used to build them. Each model is tested on real disasters it was not trained on.

The [Copernicus downloader](satellite/README.md) can produce six-band Sentinel-2 reflectance GeoTIFFs for the flood ensemble and burned-area model. [Run and publish a model](ml/README.md#publish-an-estimate-to-saol) to sync the estimate and acquisition dates through the SAOL API. The dashboard and iPhone display model estimates separately from observed hazards.

## Scope and limitations

The initial focus is flooding and potential forest fire detection. A water sensor can report a local water observation; it cannot by itself establish the extent of a flood. Light readings are indicators only and must not be presented as confirmed fire detections without validation. Earth observation and ground measurements provide different kinds of evidence and should remain distinguishable in the interface.

The Bluetooth link does not verify satellite coverage, Kinéis delivery time or end-to-end operation during a network outage. Hazard estimates and routes depend on the quality, age and location of their inputs. SAOL is a hackathon prototype for decision support, not a certified emergency warning system or a substitute for emergency services.

## Resources

- [CASSINI Hackathon tools and resources](https://www.cassini.eu/hackathons/node/104)
- [Copernicus Data Space Ecosystem](https://dataspace.copernicus.eu/)
- [Kinéis satellite IoT connectivity](https://www.kineis.com/en/spatial-iot-connectivity/)
- [FlyPix AI](https://flypix.ai/)
- [ESA APEx Algorithm Catalogue](https://algorithm-catalogue.apex.esa.int/)
- [CASSINI Hackathons GitHub repository](https://github.com/cassinihackathons)
