#!/usr/bin/env python3
"""Genera assets/icon.png (1024x1024) sin dependencias externas.

Dibujo: gema de ónixo facetada sobre fondo oscuro redondeado.
El mismo PNG alimenta `tauri icon` para todos los tamaños y plataformas.
"""

import struct
import zlib

S = 1024
CX = CY = S / 2.0

BG = (18, 18, 24, 255)  # base de la tarjeta
BG_EDGE = (12, 12, 17, 255)

# Facetas de la gema (rombo centrado, semiancho 300)
GEM_HALF = 300.0
TOP = (35, 35, 46, 255)  # faceta superior
MID = (24, 24, 32, 255)  # facetas laterales
BOT = (14, 14, 19, 255)  # faceta inferior
EDGE = (66, 66, 88, 255)  # aristas
GLINT = (222, 218, 240, 70)  # brillo sutil arriba-izquierda


def inside_rounded_rect(x: float, y: float, margin: float, radius: float) -> bool:
    if margin <= x <= S - margin and margin <= y <= S - margin:
        rx = min(x - (margin + radius), (S - margin - radius) - x, radius)
        ry = min(y - (margin + radius), (S - margin - radius) - y, radius)
        if rx >= 0 and ry >= 0:
            return True
        if rx < 0 and ry < 0:
            return (rx * rx + ry * ry) <= radius * radius
        return rx >= 0 or ry >= 0
    return False


def gem_color(x: float, y: float):
    dx = (x - CX) / GEM_HALF
    dy = (y - CY) / GEM_HALF
    m = abs(dx) + abs(dy)
    if m > 1.0:
        return None
    # brillo en la faceta superior izquierda
    if dy < 0 and dx < 0 and m < 0.82:
        return blend(TOP, GLINT, 0.55)
    if dy < -0.18:
        return TOP
    if dy > 0.34:
        return BOT
    return MID


def blend(a, b, t: float):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(4))


def pixel(x: int, y: int):
    fx, fy = float(x) + 0.5, float(y) + 0.5
    if not inside_rounded_rect(fx, fy, margin=64.0, radius=224.0):
        return (0, 0, 0, 0)

    dx = abs(fx - CX) / GEM_HALF
    dy = abs(fy - CY) / GEM_HALF
    m = dx + dy

    color = gem_color(fx, fy)
    if color is None:
        # fondo con sutil viñeta hacia los bordes de la tarjeta
        t = max(0.0, min(1.0, (max(abs(fx - CX), abs(fy - CY)) - 300.0) / 200.0))
        return blend(BG, BG_EDGE, t * 0.8)

    # aristas: banda fina cerca del rombo y bisel central vertical
    if m > 0.93:
        return EDGE
    if abs(dx) < 0.035 and fy > CY:
        return blend(color, EDGE, 0.5)
    if abs(dx) < 0.035 and fy <= CY:
        return blend(color, EDGE, 0.35)
    return color


def chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)


def main() -> None:
    raw = bytearray()
    for y in range(S):
        raw.append(0)  # filtro none por fila
        for x in range(S):
            raw.extend(pixel(x, y))

    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('>IIBBBBB', S, S, 8, 6, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(bytes(raw), 9))
    png += chunk(b'IEND', b'')

    out = 'assets/icon.png'
    with open(out, 'wb') as f:
        f.write(png)
    print(f'icon generado: {out} ({len(png) // 1024} KiB)')


if __name__ == '__main__':
    main()
