"""RFC 1321 MD5 for the Bakong KHQR transaction lookup identifier."""

import math
import struct

_MASK = 0xFFFFFFFF
_CONSTANTS = tuple(int(abs(math.sin(i)) * (1 << 32)) for i in range(1, 65))
_SHIFTS = (7, 12, 17, 22) * 4 + (5, 9, 14, 20) * 4 + (4, 11, 16, 23) * 4 + (6, 10, 15, 21) * 4


def md5_hex(data: bytes) -> str:
    bit_count = len(data) * 8
    padded = data + b"\x80" + bytes((55 - len(data)) % 64) + struct.pack("<Q", bit_count)
    state = (0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476)
    for words in struct.iter_unpack("<16I", padded):
        a, b, c, d = state
        for i, shift in enumerate(_SHIFTS):
            if i < 16:
                f, index = (b & c) | (~b & d), i
            elif i < 32:
                f, index = (d & b) | (~d & c), (5 * i + 1) % 16
            elif i < 48:
                f, index = b ^ c ^ d, (3 * i + 5) % 16
            else:
                f, index = c ^ (b | ~d), (7 * i) % 16
            value = (a + f + _CONSTANTS[i] + words[index]) & _MASK
            rotated = (value << shift) | (value >> (32 - shift))
            a, b, c, d = d, (b + rotated) & _MASK, b, c
        state = tuple((old + new) & _MASK for old, new in zip(state, (a, b, c, d), strict=True))
    return struct.pack("<4I", *state).hex()
