# Demo light sensor

For the demonstration, an Arduino with a light sensor stands in for a field monitoring station. When the sensor sees light, a **Fire start** appears on the SAOL map:

1. The Arduino is plugged into the Mac by USB and prints `FIRE` when it sees light.
2. `light_fire.py`, on the Mac, reads that and files a "Fire start" incident on the SAOL server.
3. The dashboard draws it with the flame marker, and phones receive it like any other incident.

The fire is staged: every fire start says "Staged for the SAOL demonstration, not a real fire."

## What the Arduino sketch must do

- Open the serial port at **9600 baud**: `Serial.begin(9600);`
- When the sensor sees light, print a line containing `FIRE`: `Serial.println("FIRE");`

Any other line is shown on the Mac as it comes in, which helps with debugging: for example, print the raw sensor reading. Printing `FIRE` repeatedly is fine. After a report, the script ignores the sensor for 60 seconds (`--cooldown`), so holding a light over it files one fire start, not one a second. Choosing the brightness threshold is up to the sketch.

## Run it

The SAOL server must be running (`server/run.sh`). From the repository root, with the [Python environment](../server/RUNNING.md#1-one-time-setup) set up:

```sh
.venv/bin/python sensors/light_fire.py
```

It finds the Arduino by itself, as `/dev/cu.usbmodem…` or `/dev/cu.usbserial…`. If it doesn't, list the ports with `ls /dev/cu.*` and pass one with `--port`. Close the Arduino IDE's Serial Monitor first: only one program can read the port at a time.

| Option | Does |
| --- | --- |
| `--test` | No Arduino needed: press Enter to report a fire. For rehearsing. |
| `--at LON,LAT` | Where the fire start goes. Default `32.80,46.545`, in the fire area east of Kherson, about 1 km north-east of the replay's reported ignition. |
| `--cooldown SECONDS` | How long to ignore the sensor after a report. Default 60. |
| `--keep` | Keep the fire starts earlier runs filed. By default each run removes them first, so each demo starts with none. |
| `--server URL` | Another SAOL server, for example the ngrok address. Default `http://localhost:8787`. |

Filing needs the authority key, which the script reads from `SAOL_WRITE_KEY` or `server/.env`. Stop it with Ctrl-C. If the Arduino is unplugged, the script waits and reconnects.
