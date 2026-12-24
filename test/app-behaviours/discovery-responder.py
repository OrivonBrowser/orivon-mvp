# A program outside the browser that holds a discovery port and answers a question asked of a multicast group,
# as a multicast DNS responder does: argv is the group, the port and the address of the network card to join on.
import socket
import struct
import sys

group, port, card = sys.argv[1], int(sys.argv[2]), sys.argv[3]
sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
if sys.platform == 'darwin':
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
sock.bind(('0.0.0.0', port))
sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, struct.pack('4s4s', socket.inet_aton(group), socket.inet_aton(card)))
sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(card))
print('ready', flush=True)
while True:
    data, _ = sock.recvfrom(9000)
    if data == b'who has _orivon-test._tcp.local?':
        sock.sendto(b'printer.local has it', (group, port))
