# fksd_switcher

Schaltet 433-MHz-Funksteckdosen mit DIP-Codierung (Brennstuhl, Elro u. ä.) über ein
Brematic-Gateway GWY433 per UDP – auf der Kommandozeile, als Batch oder über eine kleine Weboberfläche.

## Voraussetzungen

- `bash` mit Unterstützung für `/dev/udp` und `flock` (util-linux)
- für die Weboberfläche zusätzlich Node.js >= 20
- ein vom Rechner aus erreichbares Gateway

## Schnellstart

Adresse des Gateways setzen (Standard: `192.168.1.6`):

```sh
export BREMATIC_HOST=192.168.1.6
```

Kommandozeile:

```sh
./readableInput.sh 25A 1             # einschalten
./readableInput.sh 25A 0             # ausschalten
./readableInput.sh 25A               # umschalten (anhand des zuletzt gesendeten Zustands)
./bash_brematic.sh 0100110000 1      # dasselbe Gerät als Bitfolge
```

Batch über die Standardeingabe, eine Zeile je Steckdose (`STECKDOSE [ZUSTAND]`). Leerzeilen und
Zeilen mit `#` am Anfang werden übersprungen:

```sh
./readableInput.sh <<'EOF'
# Wohnzimmer
25A 1
1B 0
EOF
```

Sind Argumente angegeben, wird die Standardeingabe ignoriert. In Umgebungen ohne Terminal
(z. B. cron) wird ohne Argumente von der Standardeingabe gelesen.

Weboberfläche:

```sh
cd node_microsrv
npm ci
npm start                            # http://127.0.0.1:42421
```

### Bezeichnung der Steckdosen

Die Ziffern nennen die auf ON stehenden DIP-Schalter 1–5, der Buchstabe den Schalter A–E.
`25A` heißt: DIP 2 und 5 auf ON, dazu A – als Bitfolge `01001` + `10000`.
Groß- und Kleinschreibung ist egal; ohne Ziffern (`A`) stehen alle DIPs 1–5 auf OFF.

### Exit-Codes

| Code | Bedeutung |
| --- | --- |
| 0 | gesendet |
| 1 | Senden oder Speichern des Zustands fehlgeschlagen; im Batch: mindestens eine Zeile fehlerhaft oder ungültig (die übrigen werden trotzdem ausgeführt) |
| 2 | ungültige Eingabe oder Aufruf ohne Argumente im Terminal |

## Konfiguration

Skripte (der Webserver reicht seine Umgebung an sie weiter):

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `BREMATIC_HOST` | `192.168.1.6` | Adresse des Gateways |
| `BREMATIC_PORT` | `49880` | UDP-Port des Gateways |
| `BREMATIC_STATE_FILE` | `brematic.cfg` im Verzeichnis des Skripts | zuletzt gesendete Zustände, Zeilen der Form `25A:1` |
| `BREMATIC_DELAY` | `1` | Pause in Sekunden nach dem Senden, damit das Gateway nachkommt; über den Webserver deutlich unter 10 bleiben (Zeitlimit je Steckdose) |

Webserver:

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `PORT` | `42421` | TCP-Port |
| `ADDRESS` | `127.0.0.1` | Adresse, an die der Server gebunden wird |
| `ALLOWED_ORIGINS` | leer | weitere erlaubte Origins, kommagetrennt, z. B. `https://heim.example`; leer = keine CORS-Header |
| `ALLOWED_HOSTS` | leer | erlaubte Hostnamen ohne Port, kommagetrennt; leer = keine Prüfung |
| `DISABLE_GET_SWITCH` | – | `1` = `GET /switch` antwortet mit 405 |

## HTTP-API

### `POST /switch`

```sh
curl -X POST http://127.0.0.1:42421/switch \
  -H 'Content-Type: application/json' \
  -d '{"sockets":["25A","1B"],"state":1}'
```

```json
{"results":[{"socket":"25A","state":1,"ok":true},{"socket":"1B","state":1,"ok":true}]}
```

| Status | Bedeutung |
| --- | --- |
| 200 | alle Befehle gesendet |
| 400 | ungültige Anfrage, `{"error":"..."}`; es wurde nichts geschaltet |
| 403 | Anfrage einer fremden Website oder nicht erlaubter Host |
| 415 | `Content-Type` ist nicht `application/json` |
| 502 | mindestens ein Befehl fehlgeschlagen; Details in `results` (`"ok":false`) |

### `GET /switch` (veraltet)

```sh
curl 'http://127.0.0.1:42421/switch?t=25A,1B&s=1'
# ["Schalte 25A auf 1","Schalte 1B auf 1"]
```

Nur noch für bestehende Einbindungen. Ungültige Steckdosen werden ignoriert, jeder andere Wert
als `s=1` schaltet aus; bei Fehlern kommt 502. Für Neues `POST` verwenden.

## Sicherheit

- **Keine Anmeldung.** Wer den Server erreicht, kann schalten. Deshalb auf `127.0.0.1` lassen oder
  hinter einen Reverse-Proxy mit Authentifizierung stellen, nie direkt ins Internet.
- **Reverse-Proxy:** Der Proxy muss den ursprünglichen `Host`-Header weitergeben, sonst gilt die
  eigene Oberfläche als fremde Website (403). Alternativ die öffentliche Adresse in
  `ALLOWED_ORIGINS` eintragen.
- **`ALLOWED_HOSTS` setzen**, z. B. `ALLOWED_HOSTS=localhost,127.0.0.1`: schützt vor DNS-Rebinding.
  Jeder tatsächlich benutzte Name muss enthalten sein.
- **`DISABLE_GET_SWITCH=1` setzen**, wenn `GET` nicht gebraucht wird: Über einfaches HTTP im LAN
  senden Browser keine `Sec-Fetch-*`-Header. Eine fremde Website könnte dann etwa über ein
  eingebettetes Bild schalten, ohne dass der Server es erkennt.
- **„ok“ heißt nur „gesendet“.** Das UDP-Protokoll kennt keine Bestätigung. Gespeichert ist der
  zuletzt gesendete Zustand, nicht der tatsächliche; eine Fernbedienung etwa ändert ihn unbemerkt.
  Im Zweifel ausdrücklich `0` oder `1` senden statt umzuschalten.

## Tests

```sh
bash tests/shell/run.sh
(cd node_microsrv && npm ci && npm test)
```

Die Tests senden nur an `127.0.0.1`, ein Gateway wird nicht benötigt.

## Umstieg von der alten Version

- Gateway-Adresse und -Port kommen aus `BREMATIC_HOST` und `BREMATIC_PORT`. Eine im Skript
  geänderte IP geht beim Aktualisieren verloren und muss dort eingetragen werden.
- Der Webserver sendet kein `Access-Control-Allow-Origin: *` mehr. Zugriffe von anderen Websites
  brauchen einen Eintrag in `ALLOWED_ORIGINS`.
- Der Batch-Betrieb schaltet nicht mehr zusätzlich `15B`.
- `readableInput.sh` ohne Argumente zeigt im Terminal die Hilfe, statt `15B` zu schalten.
- `brematic.cfg` liegt im Verzeichnis des Skripts, nicht mehr im aktuellen Verzeichnis. Das Format
  ist gleich; eine anderswo entstandene Datei dorthin verschieben oder `BREMATIC_STATE_FILE` setzen.
- Die Exit-Codes sind aussagekräftig (früher immer 0). Aufrufer mit `set -e` oder `&&` prüfen.

## Erweitern

`node_microsrv/app.js` exportiert `createApp({ switchSocket })`. Für ein anderes Gateway oder Protokoll
genügt eine eigene Funktion `switchSocket(socket, state)` (z. B. `"25A"`, `0` oder `1`); API, Prüfungen und
Oberfläche bleiben unverändert. Ein abgelehntes Promise bedeutet „fehlgeschlagen“.
`index.js` startet den Server und ist die Stelle, an der sie übergeben wird.

## Lizenz

GPLv3, siehe [LICENSE](LICENSE).
