# Running the SAOL server

How to set the server up once, run it, restart it, and load the flood and bridge data. For the API itself, see [README.md](README.md).

## Quick start

After the [one-time setup](#1-one-time-setup):

```sh
server/run.sh
```

It works from any folder. The script:

1. Checks Node.js and `server/.env`, and creates `.env` from the example if it's missing.
2. Stops a SAOL server already running on the port, so running the script again is a restart. **Every start puts the bridge suggestions back up for review**, so run it before each run-through of the demo.
3. Starts the server and waits until it answers.
4. The first time, with an empty database, loads the observed flood and the bridge suggestions. This takes a minute or two and needs the Python environment. On every start, it also rebuilds the flood forecast replay frames with `floods/frames.py` (about 10 seconds), which puts the replay back to its start.
5. Keeps running until you press **Ctrl-C**, which stops the server.

It refuses to stop anything on the port that isn't a SAOL server. Settings such as `PORT` work as they do for `npm start`, for example `PORT=8790 server/run.sh`.

The rest of this page covers what the script does, step by step, for when you'd rather run each part by hand.

Commands are run from the repository root (`CASSINI-Hackathon/`) unless a step says otherwise.

## 1. One-time setup

You need **Node.js 24 or later** (`node --version`) and **Python 3.10 or later** for the data scripts.

```sh
cd server
npm install                  # type-checking tools only; the server has no runtime dependencies
cp .env.example .env         # skip if server/.env already exists
openssl rand -hex 16         # a new authority key
```

Open `server/.env` and set:

| Setting | What it's for |
| --- | --- |
| `SAOL_WRITE_KEY` | **The authority key.** Needed to add, change or delete anything, in the dashboard or with the scripts. Set it before the server is reachable from the internet (ngrok). Share it only with presenters. |
| `SAOL_ESTIMATE_TOKEN` | Optional. Lets `ml/publish.py` put AI estimates on the map. |
| `ALERT_CONTACTS`, `VONAGE_*` | Optional. SMS alerts; see [Alerts by SMS](README.md#alerts-by-sms). |

`server/.env` is never committed. Keep it to yourself.

For the data scripts, set up the Python environment once, also from the repository root:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
```

## 2. Start the server

`server/run.sh` does this, or by hand:

```sh
cd server
npm start
```

It's ready when it prints:

```text
SAOL API on port 8787 (database …/server/data/saol.db)
  This Mac:      http://localhost:8787/api/v1/health
  Phones on Wi-Fi: http://192.168.…:8787/api/v1/health
  Editing needs the authority key (SAOL_WRITE_KEY).
```

Leave that terminal open; the server runs until you stop it. The first time, macOS may ask whether Node may accept incoming connections. Allow it, or phones on the Wi-Fi can't connect.

If it warns `no SAOL_WRITE_KEY set`, the key is missing from `server/.env`, and anyone who can reach the server can change data.

## 3. Load the data (first time only)

`server/run.sh` does this by itself when the database has no flood or no bridge suggestions, and rebuilds the replay frames on every start.

The data is stored in `server/data/saol.db` and kept between restarts, so this is only needed once, or after deleting the database. With the server running, in a second terminal:

```sh
.venv/bin/python floods/fetch.py     # the observed Kakhovka flood, from UNOSAT (downloads ~45 MB once)
.venv/bin/python floods/bridges.py   # bridges the flood reached, as suggestions for review (1–2 minutes)
.venv/bin/python floods/frames.py    # the flood forecast replay frames for the dashboard timeline (~10 seconds)
```

All three read the authority key from `server/.env`. See [floods/README.md](../floods/README.md) for details.

## 4. Check it works

```sh
curl http://localhost:8787/api/v1/health
```

The answer should include `"ok":true` and `"writeProtected":true`. Then start the dashboard ([web/README.md](../web/README.md)) and check that it says **Connected to SAOL server**, shows the flood, and lists the bridges under **Incidents → To review**.

## 5. Stop or restart

- **Stop:** press **Ctrl-C** in the server's terminal.
- **Restart:** run `server/run.sh` again, which stops the old server first. By hand: stop it, then run `npm start` again.

**Every start puts the bridge suggestions back up for review**, including ones confirmed or dismissed since, so restart before each run-through of the demo. When anything was reset, the start-up message says how many:

```text
  Suggestions put back up for review: 3
```

Everything else is kept: the flood, refuges, and incidents added by hand.

While the server restarts, the dashboard shows it as unreachable and reconnects by itself; phones catch up within a few seconds. An ngrok tunnel keeps working across restarts.

If you started the server somewhere you can't press Ctrl-C (another terminal, or a background job), `server/run.sh` stops it for you, or stop whatever is using its port:

```sh
lsof -ti tcp:8787 | xargs kill
```

## 6. Phones and the internet

- **Same Wi-Fi:** phones find the server by themselves (Bonjour); nothing to type.
- **Over the internet**, for example phones on mobile data during a presentation: run ngrok, as described in [Presenting over ngrok](../web/README.md#presenting-over-ngrok).

## Settings

Set these in `server/.env` or in front of `npm start` (for example `PORT=8790 npm start`).

| Setting | Default |
| --- | --- |
| `PORT` | `8787` |
| `HOST` | `0.0.0.0`, every network interface, so phones can reach it |
| `DB_PATH` | `server/data/saol.db` |
| `ADVERTISE` | `1`: announce the server to phones with Bonjour. `0` turns it off. |
| `SAOL_KHERSON_DEMO` | `0`. `1` shows the Kherson exercise controls on the dashboard. |

## Troubleshooting

| Problem | What to do |
| --- | --- |
| `EADDRINUSE` on start | A server is already running on port 8787. Stop it (step 5) or use another `PORT`. |
| The dashboard says the server is unreachable | Check the server's terminal is still running, and that the health check in step 4 answers. |
| Saves in the dashboard ask for a key | Enter the `SAOL_WRITE_KEY` from `server/.env`. |
| The scripts say the server needs the authority key | Set `SAOL_WRITE_KEY` in `server/.env`, or in the environment. |
| Phones on the Wi-Fi can't connect | Allow Node in macOS's firewall prompt, and check the phone is on the same network. Some public and venue networks block devices from reaching each other: use ngrok instead. |
| The map has no flood or no bridges | Load the data (step 3). |
| Start fails with a database error | Copy `server/data/saol.db` somewhere safe and send the error to the team. Moving the file away starts an empty database, which then needs step 3 again. |

## Back up or start fresh

The whole state is the file `server/data/saol.db` (with `saol.db-wal` and `saol.db-shm` beside it while running). To back it up, stop the server and copy those files. To start from nothing, stop the server, move them away, start it again and repeat step 3.
