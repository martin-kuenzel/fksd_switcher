#!/bin/bash
# Tests für bash_brematic.sh und readableInput.sh; Aufruf: bash tests/shell/run.sh
# Sendet ausschließlich an einen lokalen Listener auf 127.0.0.1.

export LC_ALL=C
TEST_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
ROOT=$(cd -- "$TEST_DIR/../.." && pwd)
TMP=$(mktemp -d)
listener=""
cleanup() {
    [[ -n $listener ]] && kill "$listener" 2> /dev/null
    rm -rf -- "$TMP"
}
trap cleanup EXIT

RECEIVED=$TMP/received
export BREMATIC_HOST=127.0.0.1 BREMATIC_DELAY=0 BREMATIC_STATE_FILE=$TMP/state.cfg

python3 "$TEST_DIR/udp_listener.py" "$TMP/port" "$RECEIVED" &
listener=$!
for ((i = 0; i < 100; i++)); do [[ -f $TMP/port ]] && break; sleep 0.1; done
[[ -f $TMP/port ]] || { echo "Listener startet nicht" >&2; exit 1; }
BREMATIC_PORT=$(< "$TMP/port")
export BREMATIC_PORT

passed=0 failed=0
check() { # <Beschreibung> <erwartet> <erhalten>
    if [[ $2 == "$3" ]]; then
        ((passed++))
    else
        ((failed++))
        printf 'FEHLER: %s\n  erwartet: %q\n  erhalten: %q\n' "$1" "$2" "$3"
    fi
}

# Startzustand: Statusdatei mit den angegebenen Zeilen, nichts empfangen
reset() {
    if (($#)); then printf '%s\n' "$@" > "$BREMATIC_STATE_FILE"; else rm -f -- "$BREMATIC_STATE_FILE"; fi
    : > "$RECEIVED"
}
# Führt den Befehl aus und füllt out, err, rc
run() {
    out=$("$@" 2> "$TMP/err")
    rc=$?
    err=$(< "$TMP/err")
}
state() { [[ ! -f $BREMATIC_STATE_FILE ]] || cat -- "$BREMATIC_STATE_FILE"; }
# Wartet auf <n> Datagramme und gibt die tatsächliche Anzahl aus
count() {
    local i n=0
    for ((i = 0; i < 50; i++)); do
        n=$(wc -l < "$RECEIVED")
        ((n >= $1)) && break
        sleep 0.05
    done
    # Kurz nachwarten, um überzählige Datagramme zu bemerken
    sleep 0.05
    wc -l < "$RECEIVED"
}

READABLE=$ROOT/readableInput.sh
BREMATIC=$ROOT/bash_brematic.sh

# --- Nutzdaten: Sollwerte mit den ursprünglichen Skripten aufgezeichnet ------
P="'TXP:0,0,10,5600,350,25,1,"
ON="3,1,3,1,3,3,1,1,16;\\n'"
OFF="3,3,1,1,3,1,1,1,16;\\n'"
golden() { # <Steckdose> <0|1> <Bits> <Sollwert>
    reset
    run "$READABLE" "$1" "$2"
    check "$1 $2: Rückgabewert" 0 "$rc"
    check "$1 $2: Ausgabe" "CURRENT_STATUS von $1 ($3) auf $2 gesetzt." "$out"
    check "$1 $2: genau ein Datagramm" 1 "$(count 1)"
    check "$1 $2: Nutzdaten" "$4" "$(< "$RECEIVED")"
    check "$1 $2: Status" "$1:$2" "$(state)"
}
golden 25A 1 0100110000 "${P}3,3,1,1,3,1,3,1,3,3,1,1,3,3,1,1,3,1,3,1,3,1,3,1,3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,${ON}"
golden 25A 0 0100110000 "${P}3,3,1,1,3,1,3,1,3,3,1,1,3,3,1,1,3,1,3,1,3,1,3,1,3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,${OFF}"
golden 5A 1 0000110000 "${P}3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,3,1,3,1,3,1,3,1,3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,${ON}"
golden 5A 0 0000110000 "${P}3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,3,1,3,1,3,1,3,1,3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,${OFF}"
golden 15B 1 1000101000 "${P}3,1,3,1,3,3,1,1,3,3,1,1,3,3,1,1,3,1,3,1,3,3,1,1,3,1,3,1,3,3,1,1,3,3,1,1,3,3,1,1,${ON}"
golden 13E 0 1010000001 "${P}3,1,3,1,3,3,1,1,3,1,3,1,3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,3,1,3,1,${OFF}"
golden 12345D 1 1111100010 "${P}3,1,3,1,3,1,3,1,3,1,3,1,3,1,3,1,3,1,3,1,3,3,1,1,3,3,1,1,3,3,1,1,3,1,3,1,3,3,1,1,${ON}"
golden C 0 0000000100 "${P}3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,3,3,1,1,3,1,3,1,3,3,1,1,3,3,1,1,${OFF}"

# --- bash_brematic.sh direkt -------------------------------------------------
reset
run "$BREMATIC"
check "ohne Argumente: Vorgabe 25A, umschalten" "CURRENT_STATUS von 25A (0100110000) auf 1 gesetzt." "$out"
run "$BREMATIC" 0100110000
check "erneutes Umschalten" "25A:0" "$(state)"

# --- Statusdatei -------------------------------------------------------------
reset 25A:1 15A:1
run "$READABLE" 5A
check "5A trifft nicht 25A: schaltet an" $'25A:1\n15A:1\n5A:1' "$(state)"
run "$READABLE" 25A
check "nur der exakte Eintrag ändert sich" $'25A:0\n15A:1\n5A:1' "$(state)"

reset 25A:0
# Broadcast ohne SO_BROADCAST lehnt der Kernel sofort ab, es verlässt nichts den Rechner
run env BREMATIC_HOST=255.255.255.255 "$READABLE" 25A 1
check "Senden scheitert: Rückgabewert" 1 "$rc"
check "Senden scheitert: Status unverändert" "25A:0" "$(state)"
check "Senden scheitert: keine Erfolgsmeldung" "" "$out"
check "Senden scheitert: Meldung auf stderr" "Fehler: Senden an 255.255.255.255:$BREMATIC_PORT fehlgeschlagen" "$err"

reset
run env BREMATIC_STATE_FILE="$TMP/fehlt/state.cfg" "$READABLE" 25A 1
check "Statusdatei nicht anlegbar: Rückgabewert" 1 "$rc"
check "Statusdatei nicht anlegbar: nichts gesendet" 0 "$(count 0)"

# --- Eingabeprüfung ----------------------------------------------------------
reset
invalid() { # <Befehl...>
    run "$@"
    check "ungültig '${*##*/}': Rückgabewert" 2 "$rc"
    check "ungültig '${*##*/}': Meldung auf stderr" 1 "$([[ -n $err ]] && echo 1)"
}
invalid "$READABLE" ""
invalid "$READABLE" 6A
invalid "$READABLE" 25
invalid "$READABLE" 25F
invalid "$READABLE" A25
invalid "$READABLE" 123451A
invalid "$READABLE" $'25A\n15B' 1
invalid "$READABLE" 25A 2
invalid "$READABLE" 25A ""
invalid "$READABLE" 25A 1 1
invalid "$BREMATIC" 010011000
invalid "$BREMATIC" 01001100002 1
invalid "$BREMATIC" 0100110000 an
invalid env BREMATIC_PORT=abc "$READABLE" 25A 1
invalid env BREMATIC_PORT=0 "$READABLE" 25A 1
invalid env BREMATIC_PORT=70000 "$READABLE" 25A 1
invalid env BREMATIC_HOST=127.0.0.1/1 "$READABLE" 25A 1
invalid env BREMATIC_DELAY=x "$READABLE" 25A 1
check "ungültige Eingaben senden nichts" 0 "$(count 0)"
check "ungültige Eingaben legen keine Statusdatei an" "" "$(ls "$BREMATIC_STATE_FILE" 2> /dev/null)"

run "$READABLE" 552a 1
check "Kleinbuchstaben, doppelte Ziffern" "25A:1" "$(state)"

# --- Listenbetrieb -----------------------------------------------------------
reset 25A:0
run "$READABLE" < <(printf '# Kommentar\n\n25A\n  # eingerückt\n3C 0\n1D 1\r\n4E 1')
check "Liste: Rückgabewert" 0 "$rc"
check "Liste: kein zusätzliches 15B, 25A umgeschaltet" $'25A:1\n3C:0\n1D:1\n4E:1' "$(state)"
check "Liste: Anzahl Datagramme" 4 "$(count 4)"

reset
run "$READABLE" < <(printf '9Z 1\n25A 7\n3C 1\n')
check "Liste mit Fehlern: Rückgabewert" 1 "$rc"
check "Liste mit Fehlern: Rest wird ausgeführt" "3C:1" "$(state)"

reset
run "$READABLE" < /dev/null
check "leere Liste schaltet nichts" "0:0" "$rc:$(count 0)"

run "$READABLE" 25A 1 < <(printf '3C 1\n')
check "mit Argumenten wird stdin ignoriert" "25A:1" "$(state)"

# --- Arbeitsverzeichnis ------------------------------------------------------
reset
mkdir "$TMP/kopie" "$TMP/bin"
cp -- "$READABLE" "$BREMATIC" "$TMP/kopie/"
ln -s "$TMP/kopie/readableInput.sh" "$TMP/bin/schalte"
run env -C / -u BREMATIC_STATE_FILE "$TMP/bin/schalte" 25A 1
check "fremdes Arbeitsverzeichnis, Symlink: Rückgabewert" 0 "$rc"
check "Statusdatei liegt neben dem Skript" "25A:1" "$(cat "$TMP/kopie/brematic.cfg")"

# --- Gleichzeitige Aufrufe ---------------------------------------------------
reset
pids=()
for s in 1A 2A 3A 4A 5A 1B 2B 3B 4B 5B; do
    "$READABLE" "$s" 1 > /dev/null & pids+=($!)
    "$READABLE" C > /dev/null & pids+=($!)
done
wait "${pids[@]}"
check "parallel: keine verlorenen Einträge" 11 "$(state | sort -u | wc -l)"
check "parallel: 10x umschalten ergibt aus" "C:0" "$(state | grep '^C:')"
check "parallel: alle Datagramme" 20 "$(count 20)"

reset
start=${EPOCHREALTIME/[.,]/}
BREMATIC_DELAY=0.3 "$READABLE" 1A 1 > /dev/null & pids=($!)
BREMATIC_DELAY=0.3 "$READABLE" 2A 1 > /dev/null & pids+=($!)
wait "${pids[@]}"
check "parallel: Pausen laufen nacheinander" 1 "$((${EPOCHREALTIME/[.,]/} - start >= 600000))"

echo "$passed bestanden, $failed fehlgeschlagen"
((failed == 0))
