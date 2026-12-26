#!/usr/bin/env python3
"""Crea un proyecto de prueba grande para medir Onyx (nunca sobre datos reales).

Uso: proyecto.py CARPETA [NOTAS]
- NOTAS notas (5000 por defecto) en 50 carpetas, de 1 a 6 KB, con encabezados, listas, tareas,
  etiquetas y [[enlaces]] entre ellas;
- `enorme.md`: 10 MB de párrafos (la nota de 53 s en abrir);
- `enlaces.md`: 1 MB con 13 000 [[enlaces]].
Siempre sale igual (semilla fija).
"""
import os
import random
import sys

WORDS = (
    "piedra río montaña camino ciudad libro nota idea proyecto tiempo casa luz sombra agua fuego viento "
    "tierra árbol hoja raíz semilla canción palabra mano ojo voz mesa silla puerta ventana calle mapa "
    "señal número cuenta lista tarea fecha mañana tarde noche invierno verano otoño primavera café pan "
    "sal azúcar música color forma línea punto círculo cuadro jardín puente torre barco tren avión"
).split()


def sentence(rng, n=None):
    n = n or rng.randint(6, 18)
    s = " ".join(rng.choice(WORDS) for _ in range(n))
    return s[0].upper() + s[1:] + "."


def paragraph(rng):
    return " ".join(sentence(rng) for _ in range(rng.randint(2, 6)))


def main():
    root = sys.argv[1]
    count = int(sys.argv[2]) if len(sys.argv) > 2 else 5000
    rng = random.Random(42)
    names = [f"carpeta {i // 100:02d}/nota {i:05d} {rng.choice(WORDS)}" for i in range(count)]
    for i, name in enumerate(names):
        path = os.path.join(root, name + ".md")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        body = [f"---\ntags: [{rng.choice(WORDS)}, {rng.choice(WORDS)}]\n---\n", f"# {name.split('/')[-1]}\n"]
        size = rng.randint(1000, 6000)
        while sum(map(len, body)) < size:
            kind = rng.random()
            if kind < 0.15:
                body.append(f"## {sentence(rng, 3)[:-1]}\n")
            elif kind < 0.3:
                body.append("\n".join(f"- {sentence(rng, 6)}" for _ in range(rng.randint(2, 5))) + "\n")
            elif kind < 0.38:
                body.append("\n".join(f"- [{rng.choice(' x')}] {sentence(rng, 5)}" for _ in range(3)) + "\n")
            else:
                links = " ".join(f"[[{rng.choice(names).split('/')[-1]}]]" for _ in range(rng.randint(0, 3)))
                body.append(f"{paragraph(rng)} {links} #{rng.choice(WORDS)}\n")
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write("\n".join(body))
    big = []
    size = 0
    while size < 10 * 1024 * 1024:
        p = f"## {sentence(rng, 3)[:-1]}\n" if rng.random() < 0.05 else paragraph(rng) + "\n"
        big.append(p)
        size += len(p.encode())
    with open(os.path.join(root, "enorme.md"), "w", encoding="utf-8", newline="\n") as f:
        f.write("# Enorme\n\n" + "\n".join(big))
    with open(os.path.join(root, "enlaces.md"), "w", encoding="utf-8", newline="\n") as f:
        f.write("# Enlaces\n\n")
        for i in range(13000):
            f.write(f"Línea {i} con [[{names[i % count].split('/')[-1]}]] y algo de texto.\n\n")


if __name__ == "__main__":
    main()
