#!/bin/bash
# Brematic GWY433: Funksteckdosen über DIP-Codierung schalten (Brennstuhl / Elro / etc.)
#
# Aufruf: ./bash_brematic.sh [10 Bits] [0|1]
#   Bits:  5 Master-DIPs (1-5) + 5 Slave-DIPs (A-E), Vorgabe 0100110000 (= 25A)
#   0|1:   aus|an, ohne Angabe wird umgeschaltet
#
# Umgebungsvariablen:
#   BREMATIC_HOST        Adresse des Gateways       (192.168.1.6)
#   BREMATIC_PORT        UDP-Port des Gateways      (49880)
#   BREMATIC_STATE_FILE  Statusdatei                (brematic.cfg neben dem Skript)
#   BREMATIC_DELAY       Pause in Sekunden nach dem Senden (1)
#
# Rückgabewert: 0 ok, 1 Senden/Statusdatei fehlgeschlagen, 2 ungültige Eingabe
#
# Alle Kombinationen abschalten:
#   for m in {0..1}{0..1}{0..1}{0..1}{0..1}; do for s in 10000 01000 00100 00010 00001; do ./bash_brematic.sh $m$s 0; done; done

LC_ALL=C # Zeichenbereiche wie [A-E] unabhängig von der Spracheinstellung

SCRIPT_DIR=$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")
HOST=${BREMATIC_HOST:-192.168.1.6}
PORT=${BREMATIC_PORT:-49880}
STATE_FILE=${BREMATIC_STATE_FILE:-$SCRIPT_DIR/brematic.cfg}
DELAY=${BREMATIC_DELAY:-1}

# --- Protokoll -------------------------------------------------------------
# Nachricht: TXP:sA,sG,sRepeat,sPause,sTune,sBaud,<Startimpuls>,<10 DIP-Bits><AN|AUS>,<Version>,1,sSpeed;
# Nutzdaten sind Impulslängen: 1 = kurz, 3 = lang.
sA=0
sG=0
sRepeat=10   # Wiederholungen
sPause=5600  # Pause zwischen den Wiederholungen
sTune=350    # Länge eines kurzen Impulses
sBaud=25
sSpeed=16
txVersion=1
HEAD="TXP:$sA,$sG,$sRepeat,$sPause,$sTune,$sBaud,1,"
TAIL=",$txVersion,1,$sSpeed;"
SEQ_0="3,3,1,1," # DIP aus
SEQ_1="3,1,3,1," # DIP an
AN="3,1,3,1,3,3"
AUS="3,3,1,1,3,1"

die() { # <Rückgabewert> <Meldung>
    echo "Fehler: $2" >&2
    exit "$1"
}

# Nachricht für <Bits> <0|1>
build_message() {
    local bits=$1 seq="" cmd=$AUS i
    for ((i = 0; i < ${#bits}; i++)); do
        if [[ ${bits:i:1} == 1 ]]; then seq+=$SEQ_1; else seq+=$SEQ_0; fi
    done
    [[ $2 == 1 ]] && cmd=$AN
    printf '%s' "$HEAD$seq$cmd$TAIL"
}

# Lesbarer Name für <Bits>, z.B. 0100110000 -> 25A
socket_name() {
    local bits=$1 labels=12345ABCDE name="" i
    for ((i = 0; i < ${#bits}; i++)); do
        [[ ${bits:i:1} == 1 ]] && name+=${labels:i:1}
    done
    printf '%s' "$name"
}

# --- Statusdatei (Zeilen "25A:1") ------------------------------------------
read_state() { # <Name>
    local key value state=0
    while IFS=: read -r key value || [[ -n $key ]]; do
        [[ $key == "$1" && $value == 1 ]] && state=1
    done < "$STATE_FILE"
    printf '%s' "$state"
}

write_state() { # <Name> <0|1>
    local line content="" found=0
    while IFS= read -r line || [[ -n $line ]]; do
        if [[ ${line%%:*} == "$1" ]]; then
            ((found)) && continue
            line="$1:$2"
            found=1
        fi
        content+=$line$'\n'
    done < "$STATE_FILE" || return 1
    ((found)) || content+="$1:$2"$'\n'
    printf '%s' "$content" > "$STATE_FILE"
}

# --- Eingaben prüfen -------------------------------------------------------
(($# <= 2)) || die 2 "zu viele Argumente (Aufruf: ${0##*/} [10 Bits] [0|1])"
BITS=${1-0100110000}
[[ $BITS =~ ^[01]{10}$ ]] || die 2 "ungültige Bitfolge '$BITS' (erwartet: 10 Stellen 0/1)"
if (($# == 2)); then
    [[ $2 =~ ^[01]$ ]] || die 2 "ungültiger Zustand '$2' (erwartet: 0 oder 1)"
fi
[[ $HOST =~ ^[A-Za-z0-9._:-]+$ ]] || die 2 "ungültiger BREMATIC_HOST '$HOST'"
if [[ ! $PORT =~ ^[0-9]{1,5}$ ]] || ((10#$PORT < 1 || 10#$PORT > 65535)); then
    die 2 "ungültiger BREMATIC_PORT '$PORT'"
fi
[[ $DELAY =~ ^[0-9]+(\.[0-9]+)?$ ]] || die 2 "ungültiger BREMATIC_DELAY '$DELAY'"

# --- Schalten --------------------------------------------------------------
# Die Sperre auf der Statusdatei gilt bis zum Skriptende, also auch während
# Senden und Pause: Befehle erreichen das Gateway dadurch nacheinander.
{ exec {lock}<> "$STATE_FILE"; } 2> /dev/null || die 1 "Statusdatei '$STATE_FILE' nicht beschreibbar"
flock "$lock" || die 1 "Statusdatei '$STATE_FILE' nicht sperrbar"

NAME=$(socket_name "$BITS")
if (($# == 2)); then
    STATE=$2
else
    STATE=$((1 - $(read_state "$NAME")))
fi

# Ein printf = ein Datagramm
{ printf '%s\n' "$(build_message "$BITS" "$STATE")" > "/dev/udp/$HOST/$PORT"; } 2> /dev/null ||
    die 1 "Senden an $HOST:$PORT fehlgeschlagen"

write_state "$NAME" "$STATE"
written=$?
sleep "$DELAY"
((written == 0)) || die 1 "Statusdatei '$STATE_FILE' konnte nicht geschrieben werden"

echo "CURRENT_STATUS von $NAME ($BITS) auf $STATE gesetzt."
