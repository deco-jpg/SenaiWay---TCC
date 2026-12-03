"""Conferência do mapa.json DE VERDADE (não do mini-campus do conftest).

Rode `pytest` sempre que editar o mapa.json: se algum teste daqui ficar
vermelho, a mensagem diz qual ponto ou par de destinos tem problema.
"""
from itertools import permutations

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.config import get_settings
from app.services.erros import MapaInvalido, RotaInexistente
from app.services.grafo import Grafo, carregar_mapa, validar_mapa
from app.services.roteamento import menor_caminho, montar_rota


@pytest.fixture(scope="module")
def mapa_real():
    return carregar_mapa(get_settings().mapa_path)


def test_mapa_real_e_valido(mapa_real):
    assert validar_mapa(mapa_real) == []


def test_mapa_real_sem_destinos_isolados(mapa_real):
    assert Grafo(mapa_real).destinos_isolados() == []


def test_todos_os_destinos_tem_rota(mapa_real):
    grafo = Grafo(mapa_real)
    destinos = [p.id for p in grafo.blocos()]
    sem_rota = []
    for origem, destino in permutations(destinos, 2):
        try:
            menor_caminho(grafo, origem, destino)
        except RotaInexistente:
            sem_rota.append(f"{origem}->{destino}")
    assert sem_rota == []


def test_servidor_carrega_o_mapa_ao_subir():
    # "with" dispara o lifespan, como o uvicorn faz ao iniciar
    with TestClient(main.app) as client:
        assert client.get("/health").status_code == 200


def test_servidor_nao_sobe_com_mapa_invalido(monkeypatch):
    def mapa_quebrado():
        raise MapaInvalido(["Conexão 'A' -> 'Q' usa ponto inexistente: 'Q'"])

    monkeypatch.setattr(main, "get_grafo", mapa_quebrado)
    with pytest.raises(MapaInvalido):
        with TestClient(main.app):
            pass


def test_bloco_i_so_tem_acesso_por_escada(mapa_real):
    """O Bloco I tem escada na entrada: com 'rota acessível' não há caminho."""
    grafo = Grafo(mapa_real)
    caminho, _ = menor_caminho(grafo, "A", "I")  # rota normal existe
    assert caminho[-1] == "I"
    with pytest.raises(RotaInexistente):
        menor_caminho(grafo, "A", "I", somente_acessivel=True)


# ------------------------------------------- mapa em vetor (alternativa à ortofoto)


def test_svg_do_mapa_tem_o_mesmo_tamanho_da_ortofoto(mapa_real):
    """O front desenha o SVG nas mesmas coordenadas da foto: se o tamanho divergir, a rota fica torta."""
    import xml.etree.ElementTree as ET

    raiz = ET.parse(get_settings().mapa_path.parent / "mapa_virtualizado.svg").getroot()
    assert raiz.attrib["viewBox"].split() == ["0", "0", str(mapa_real.imagem.largura), str(mapa_real.imagem.altura)]
    ids = {e.attrib.get("id") for e in raiz.iter() if e.attrib.get("id")}
    assert {"verde", "predios", "fora"} <= ids  # o front lê esses caminhos (fora = área fora do campus)


def test_svg_do_mapa_e_servido_pela_api():
    with TestClient(main.app) as client:
        r = client.get("/static/mapa_virtualizado.svg")
    assert r.status_code == 200
    assert "svg" in r.headers["content-type"]


# ------------------------------------------- Recepção -> blocos do sul: pela via, não pelo estacionamento


@pytest.mark.parametrize("destino", ["J", "K", "M", "N"])
def test_rota_da_recepcao_ao_sul_segue_a_via_e_nao_o_estacionamento(mapa_real, destino):
    ida = montar_rota(Grafo(mapa_real), "REC", destino)
    volta = montar_rota(Grafo(mapa_real), destino, "REC")
    for rota in (ida, volta):
        ids = [p.id for p in rota.pontos]
        assert not {"W1", "E1"} & set(ids), ids
        assert {"V4", "V6", "LG", "S1"} <= set(ids), ids  # via principal -> corredor F/G -> rua interna


def test_recepcao_ao_estacionamento_continua_direta(mapa_real):
    rota = montar_rota(Grafo(mapa_real), "REC", "EST")
    assert [p.id for p in rota.pontos] == ["REC", "W1", "E1", "EST"]
    assert rota.distancia_m == 70.4  # a penalidade nunca aparece na distância mostrada


@pytest.mark.parametrize("a,b", [("CANT", "EST"), ("EST", "CANT")])
def test_cantina_ao_estacionamento_sai_pela_recepcao_e_desce_pelo_lado_oeste(mapa_real, a, b):
    """Caminho ideal pedido: pela via principal até a Recepção e desce pelo lado oeste (não dá a volta pelo F/G)."""
    ids = [p.id for p in montar_rota(Grafo(mapa_real), a, b).pontos]
    ida = ["CANT", "PC", "V3", "V2", "REC", "W1", "E1", "EST"]
    assert ids == (ida if a == "CANT" else ida[::-1])
    assert not {"V4", "V5", "V6", "LG", "S1", "E2"} & set(ids)


def test_do_bloco_k_ao_estacionamento_atravessa_o_estacionamento(mapa_real):
    rota = montar_rota(Grafo(mapa_real), "K", "EST")
    assert [p.id for p in rota.pontos] == ["K", "T1", "E2", "E1", "EST"]
