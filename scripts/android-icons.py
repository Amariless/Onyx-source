#!/usr/bin/env python3
"""Iconos de Android a partir de apps/desktop/src-tauri/icons/icon.png.

`tauri icon` deja la gema tocando los bordes del primer plano del icono
adaptable, y Android recorta ese lienzo (solo se ve el círculo central de
66 de 108 dp): la gema salía cortada. Aquí va centrada dentro de la zona
segura, sobre fondo blanco, y los iconos clásicos (cuadrado y redondo) se
dibujan con el mismo margen.

Uso: python3 scripts/android-icons.py   (requiere Pillow)
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "apps/desktop/src-tauri/icons/icon.png"
RES = ROOT / "apps/desktop/src-tauri/gen/android/app/src/main/res"
BACKGROUND = (255, 255, 255, 255)

# densidad → (lado del primer plano adaptable, lado del icono clásico)
DENSITIES = {
    "mdpi": (108, 48),
    "hdpi": (162, 72),
    "xhdpi": (216, 96),
    "xxhdpi": (324, 144),
    "xxxhdpi": (432, 192),
}


def fitted(gem: Image.Image, canvas: int, share: float) -> Image.Image:
    """La gema centrada, ocupando `share` del lado del lienzo."""
    side = round(canvas * share)
    out = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    g = gem.copy()
    g.thumbnail((side, side), Image.LANCZOS)
    out.alpha_composite(g, ((canvas - g.width) // 2, (canvas - g.height) // 2))
    return out


def legacy(gem: Image.Image, size: int, round_shape: bool) -> Image.Image:
    """Icono clásico: fondo blanco (cuadrado redondeado o círculo) y la gema."""
    scale = 4  # dibujado a más resolución para suavizar el borde
    big = size * scale
    mask = Image.new("L", (big, big), 0)
    draw = ImageDraw.Draw(mask)
    if round_shape:
        draw.ellipse((0, 0, big - 1, big - 1), fill=255)
    else:
        draw.rounded_rectangle((0, 0, big - 1, big - 1), radius=big // 5, fill=255)
    mask = mask.resize((size, size), Image.LANCZOS)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(Image.new("RGBA", (size, size), BACKGROUND), (0, 0), mask)
    out.alpha_composite(fitted(gem, size, 0.62))
    return out


def main() -> None:
    gem = Image.open(SRC).convert("RGBA")
    gem = gem.crop(gem.getbbox())
    for density, (fg, classic) in DENSITIES.items():
        folder = RES / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        # la zona segura es el círculo de 66/108: la gema, al 50 % del lado
        fitted(gem, fg, 0.50).save(folder / "ic_launcher_foreground.png", optimize=True)
        legacy(gem, classic, False).save(folder / "ic_launcher.png", optimize=True)
        legacy(gem, classic, True).save(folder / "ic_launcher_round.png", optimize=True)
    values = RES / "values/ic_launcher_background.xml"
    values.write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
        '  <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n'
    )
    print(f"Iconos de Android en {RES}")


if __name__ == "__main__":
    main()
