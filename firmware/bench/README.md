# Bench server

A Stockbot server in Docker on the bench PC. The scanner posts to it over plain HTTP, so every scan
can be followed through the stick's log, the server's log and the database. It starts empty and holds
only test data.

Needs Docker Desktop. Run from the repository root.

```powershell
docker compose -f firmware/bench/docker-compose.yml up --build -d
```

```powershell
docker compose -f firmware/bench/docker-compose.yml logs -f stockbot
```

Copy the database out to query it (copy the `-wal` file too, or recent rows are missing):

```powershell
docker compose -f firmware/bench/docker-compose.yml cp stockbot:/data target/bench-db
```

The web app is `http://localhost:47613`. The scanner's **Server address** is
`http://<this PC's local address>:47613`.

## Point the scanner at it

A stick that already has Wi-Fi can be moved over USB, with nothing erased. It refuses while scans are
still waiting to be sent. Create a pairing code in the web app (**Devices**), then:

```powershell
firmware\stockbot.ps1 Monitor -Port COM4 -CaptureSeconds 60 -Send '15:!server http://<this PC>:47613','45:!scan <pairing code>'
```

Moving back to another server takes the same two commands with that server's address and a new code
from it.

## TLS

The deployed server is reached over TLS, which costs the scanner more time and power than plain HTTP.
To measure that locally, make a throwaway certificate authority and a certificate for this PC in
`target/bench-tls/` (never committed), from Git Bash at the repository root:

```bash
mkdir -p target/bench-tls && cd target/bench-tls
export MSYS2_ARG_CONV_EXCL='*'
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 30 \
  -keyout ca.key -out ca.pem -subj '/CN=stockbot bench CA' \
  -addext 'basicConstraints=critical,CA:TRUE'
openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
  -keyout server.key -out server.csr -subj '/CN=<this PC>'
printf 'subjectAltName=IP:<this PC>,DNS:<this PC>\nextendedKeyUsage=serverAuth\n' > server.ext
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 30 \
  -extfile server.ext -out server.pem
```

Start the proxy, then build the firmware with the authority's certificate. Such a build trusts
**only** that certificate, so it cannot reach a deployed server. Flash a normal build before moving
back.

```powershell
docker compose -f firmware/bench/docker-compose.yml --profile tls up -d
```

```powershell
$env:STOCKBOT_BENCH_CA = "$PWD\target\bench-tls\ca.pem"; firmware\stockbot.ps1 BuildFlash -TargetDir C:\sbr -Port COM4
```

The scanner's **Server address** is then `https://<this PC>:47614`.

### Cutting off replies

The proxy can drop the server's reply after a scan was accepted, to check that the retry is not counted
twice. This drops the first reply of each of the next 20 scans; without the query it prints the counts:

```powershell
docker exec bench-tls-1 wget -qO- "http://127.0.0.1:9000/?scans=20&times=1"
```

`times=2` also defeats the scanner's immediate retry. `scans=0` turns it off.

## Firewall

Allow the scanner in, from the local network only (run as administrator):

```powershell
New-NetFirewallRule -DisplayName "Stockbot bench server" -Direction Inbound -Protocol TCP -LocalPort 47613 -RemoteAddress LocalSubnet -Action Allow
```

Remove it when the bench is done:

```powershell
Remove-NetFirewallRule -DisplayName "Stockbot bench server"
```

## What differs from the real server

Plain HTTP is faster than the encrypted connection to a deployed server, so scan timing and power use
here are not the same as in real use. Say which server a measurement came from.
