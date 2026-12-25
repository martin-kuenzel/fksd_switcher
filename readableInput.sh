#!/bin/bash
# Funksteckdosen über ihre symbolische Bezeichnung schalten
#
# Einzeln: ./readableInput.sh 24C 1     (ohne 0|1 wird umgeschaltet)
# Liste:   ./readableInput.sh < datei   (Zeilen "24C 1"; Leer- und #-Zeilen werden übersprungen)
#
# Rückgabewert: 0 ok, 1 Schalten fehlgeschlagen (Liste: mindestens eine Zeile), 2 ungültige Eingabe
# Umgebungsvariablen: siehe bash_brematic.sh

LC_ALL=C # Zeichenbereiche wie [A-E] unabhängig von der Spracheinstellung

SCRIPT_DIR=$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")

# <Steckdose> [0|1]
switch_socket() {
    local socket=${1^^} labels=12345ABCDE bits="" i
    if (($# > 2)); then
        echo "Fehler: zu viele Angaben: '$*' (erwartet: STECKDOSE [0|1])" >&2
        return 2
    fi
    if [[ ! $socket =~ ^[1-5]{0,5}[A-E]$ ]]; then
        echo "Fehler: ungültige Steckdose '$1' (erwartet z.B. 24C)" >&2
        return 2
    fi
    for ((i = 0; i < ${#labels}; i++)); do
        if [[ $socket == *"${labels:i:1}"* ]]; then bits+="1"; else bits+="0"; fi
    done
    "$SCRIPT_DIR/bash_brematic.sh" "$bits" "${@:2}" < /dev/null
}

if (($# > 0)); then
    switch_socket "$@"
    exit
fi

if [[ -t 0 ]]; then
    echo "Aufruf: ${0##*/} STECKDOSE [0|1]   oder   ${0##*/} < datei" >&2
    exit 2
fi

result=0
# \r als Trenner: Dateien mit Windows-Zeilenenden funktionieren ebenfalls
while IFS=$' \t\r' read -r -a fields || ((${#fields[@]})); do
    [[ ${#fields[@]} -eq 0 || ${fields[0]} == \#* ]] && continue
    switch_socket "${fields[@]}" || result=1
done
exit "$result"
