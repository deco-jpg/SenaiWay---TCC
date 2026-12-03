"""Testes do script que regulariza o desenho do mapa em vetor (scripts/regularizar_mapa_vetorial.py)."""
import importlib.util
import math
from pathlib import Path

import pytest

_CAMINHO = Path(__file__).resolve().parents[1] / "scripts" / "regularizar_mapa_vetorial.py"
_spec = importlib.util.spec_from_file_location("regularizar_mapa_vetorial", _CAMINHO)
rg = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rg)

MEDIA = rg.FORCAS["media"]


def _angulos(anel):
    return [math.degrees(math.atan2(y2 - y1, x2 - x1)) % 90 for (x1, y1), (x2, y2) in zip(anel, anel[1:] + anel[:1])]


def test_tremido_e_degrau_viram_um_retangulo_limpo():
    # retângulo ~100x60 com cantos tortos e um degrau de 4 px na lateral direita
    torto = [(0, 0), (50, 2), (100, 0), (100, 30), (104, 30), (104, 60), (0, 62)]
    [novo], falhas = rg.regularizar_aneis([torto], MEDIA)
    assert falhas == 0
    assert len(novo) == 4
    assert all(min(a, 90 - a) < 1e-6 for a in _angulos(novo))
    assert rg.iou(torto, novo) > 0.9


def test_fachadas_vizinhas_do_mesmo_lado_ficam_alinhadas():
    a = [(0, 0), (100, 0), (100, 40), (0, 40)]
    b = [(3, 60), (103, 60), (103, 100), (3, 100)]   # parede esquerda 3 px fora da de cima
    [na, nb], _ = rg.regularizar_aneis([a, b], MEDIA)
    assert min(x for x, _ in na) == min(x for x, _ in nb)
    # e o lado direito de um NÃO é puxado para o lado esquerdo do outro (nada de prédios se fundindo)
    assert max(x for x, _ in na) - min(x for x, _ in na) >= 95


def test_predio_inclinado_de_verdade_continua_inclinado():
    # galpão fino (20x200) girado 6°: encostar nos eixos o deformaria, então mantém o ângulo dele
    rad = math.radians(6)
    base = [(0, 0), (20, 0), (20, 200), (0, 200)]
    girado = [(x * math.cos(rad) - y * math.sin(rad), x * math.sin(rad) + y * math.cos(rad)) for x, y in base]
    [novo], _ = rg.regularizar_aneis([girado], MEDIA)
    assert len(novo) == 4
    assert rg.iou(girado, novo) > 0.9
    assert any(min(a, 90 - a) > 3 for a in _angulos(novo))   # não virou retângulo alinhado aos eixos


def test_resultado_nunca_se_cruza_nem_foge_do_original():
    # contorno com uma fenda estreita: o reparo/volta ao original evita um anel inválido
    com_fenda = [(0, 0), (100, 0), (100, 100), (52, 100), (52, 40), (48, 40), (48, 100), (0, 100)]
    [novo], _ = rg.regularizar_aneis([com_fenda], MEDIA)
    assert not rg.cruza_a_si_mesmo(novo)
    assert rg.iou(com_fenda, novo) >= rg.IOU_MIN


def test_svg_do_app_tem_paredes_retas():
    """O SVG que o app usa já passou pelo regularizador: maioria das paredes em 0°/90°."""
    import re

    svg = (Path(__file__).resolve().parents[1] / "app" / "data" / "mapa_virtualizado.svg").read_text(encoding="utf-8")
    aneis = rg.ler_aneis(re.search(r'<path id="predios" d="([^"]*)"', svg).group(1))
    assert rg.pct_eixo(aneis) > 70
