"""Gera um PNG para impressão por bloco (QR + nome embaixo), na pasta qrcodes/.

Uso:
    python scripts/gerar_qrcodes.py
    python scripts/gerar_qrcodes.py --frontend https://mapa-senai.exemplo.com
"""
import argparse
import sys
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))

from app.config import get_settings  # noqa: E402
from app.services.grafo import Grafo, carregar_mapa  # noqa: E402
from app.services.qrcode_service import gerar_png, url_do_bloco  # noqa: E402


def fonte(tamanho: int) -> ImageFont.ImageFont:
    for nome in ("arialbd.ttf", "DejaVuSans-Bold.ttf"):
        try:
            return ImageFont.truetype(nome, tamanho)
        except OSError:
            continue
    return ImageFont.load_default()


def quebrar(texto: str, f: ImageFont.ImageFont, largura: int) -> list[str]:
    """Quebra o texto em linhas que cabem na largura (nomes longos não podem ser cortados)."""
    linhas, atual = [], ""
    for palavra in texto.split():
        teste = f"{atual} {palavra}".strip()
        if atual and f.getlength(teste) > largura:
            linhas.append(atual)
            atual = palavra
        else:
            atual = teste
    return [*linhas, atual]


def montar_cartaz(qr: Image.Image, titulo: str, subtitulo: str) -> Image.Image:
    margem = 40
    util = qr.width - 2 * margem
    f_tit, f_sub = fonte(48), fonte(32)
    l_tit, l_sub = quebrar(titulo, f_tit, util), quebrar(subtitulo, f_sub, util)
    alt = 20 + len(l_tit) * 58 + 12 + len(l_sub) * 40 + 30
    cartaz = Image.new("RGB", (qr.width, qr.height + alt), "white")
    cartaz.paste(qr, (0, 0))
    d = ImageDraw.Draw(cartaz)
    y = qr.height + 20
    for linha in l_tit:
        d.text((qr.width / 2, y), linha, fill="black", font=f_tit, anchor="mt")
        y += 58
    y += 12
    for linha in l_sub:
        d.text((qr.width / 2, y), linha, fill="black", font=f_sub, anchor="mt")
        y += 40
    return cartaz


def main() -> None:
    cfg = get_settings()
    ap = argparse.ArgumentParser()
    ap.add_argument("--frontend", default=cfg.frontend_url)
    args = ap.parse_args()

    saida = RAIZ / "qrcodes"
    saida.mkdir(exist_ok=True)
    grafo = Grafo(carregar_mapa(cfg.mapa_path))

    for bloco in grafo.blocos():
        url = url_do_bloco(args.frontend, bloco.id)
        qr = Image.open(BytesIO(gerar_png(url, tamanho_modulo=20)))
        cartaz = montar_cartaz(qr, f"Você está no {bloco.nome}", "Escaneie para traçar sua rota")
        arq = saida / f"qrcode-bloco-{bloco.id}.png"
        cartaz.save(arq)
        print(f"{arq.name}  ->  {url}")


if __name__ == "__main__":
    main()
