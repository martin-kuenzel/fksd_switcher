"""Test-Gateway: schreibt jedes UDP-Datagramm als repr-Zeile nach <datei>.

Aufruf: udp_listener.py <portdatei> <datei>
"""
import os
import socket
import sys

port_file, out_file = sys.argv[1:]
sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
sock.bind(("127.0.0.1", 0))
with open(port_file + ".tmp", "w") as f:
    f.write(str(sock.getsockname()[1]))
os.rename(port_file + ".tmp", port_file)
while True:
    data = sock.recv(65535)
    with open(out_file, "a") as f:
        f.write(repr(data.decode("latin-1")) + "\n")
