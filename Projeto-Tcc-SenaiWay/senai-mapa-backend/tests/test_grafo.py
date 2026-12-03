"""Infraestrutura do grafo: já deve passar (verde) desde o primeiro dia."""
import pytest

from app.schemas.mapa import Mapa
from app.services.erros import PontoNaoEncontrado
from app.services.grafo import Grafo, validar_mapa


def test_distancia_calculada_pelas_coordenadas(grafo):
    assert ("X", 10.0, True) in grafo.vizinhos("A")


def test_distancia_informada_tem_prioridade(grafo):
    assert ("C", 80.0, True) in grafo.vizinhos("A")


def test_conexao_bidirecional(grafo):
    assert ("A", 10.0, True) in grafo.vizinhos("X")


def test_filtro_de_acessibilidade(grafo):
    ids = [v[0] for v in grafo.vizinhos("X", somente_acessivel=True)]
    assert "Y" not in ids


def test_blocos_nao_incluem_passagens(grafo):
    assert [b.id for b in grafo.blocos()] == ["A", "B", "C", "Z"]


def test_locais_aparecem_como_destino():
    from app.schemas.mapa import Mapa
    from app.services.grafo import Grafo
    g = Grafo(Mapa.model_validate({
        "imagem": {"arquivo": "t.png", "largura": 100, "altura": 100, "metros_por_pixel": 1},
        "pontos": [
            {"id": "REC", "tipo": "local", "nome": "Recepção", "x": 0, "y": 0},
            {"id": "A", "tipo": "bloco", "nome": "Bloco A", "x": 10, "y": 0},
            {"id": "P1", "tipo": "passagem", "nome": "Esquina", "x": 5, "y": 0},
        ],
        "conexoes": [],
    }))
    assert [d.id for d in g.blocos()] == ["A", "REC"]  # ordem alfabética do nome


def test_ponto_inexistente(grafo):
    with pytest.raises(PontoNaoEncontrado):
        grafo.ponto("Q")


def test_aponta_destino_isolado(grafo):
    assert grafo.destinos_isolados() == ["Z"]


def test_aponta_ilha_menor_mesmo_com_conexoes():
    # A-B-E formam a ilha principal; C-D estão ligados só entre si
    g = Grafo(_mapa(
        [("A", 0, 0), ("B", 10, 0), ("E", 20, 0), ("C", 0, 50), ("D", 10, 50)],
        [("A", "B"), ("B", "E"), ("C", "D")],
    ))
    assert g.destinos_isolados() == ["C", "D"]


# ---------------------------------------------------------------------------
# validar_mapa() (implementado pelos alunos)
# ---------------------------------------------------------------------------

def _mapa(pontos, conexoes, largura=100, altura=100):
    return Mapa.model_validate({
        "imagem": {"arquivo": "t.png", "largura": largura, "altura": altura, "metros_por_pixel": 1},
        "pontos": [{"tipo": "bloco", "nome": p[0], "id": p[0], "x": p[1], "y": p[2]} for p in pontos],
        "conexoes": [{"de": c[0], "para": c[1]} for c in conexoes],
    })


def test_mapa_valido_nao_tem_erros():
    assert validar_mapa(_mapa([("A", 0, 0), ("B", 10, 0)], [("A", "B")])) == []


@pytest.mark.todo
def test_detecta_id_repetido():
    erros = validar_mapa(_mapa([("A", 0, 0), ("A", 10, 0)], []))
    assert len(erros) == 1


@pytest.mark.todo
def test_detecta_conexao_para_ponto_inexistente():
    erros = validar_mapa(_mapa([("A", 0, 0)], [("A", "Q")]))
    assert len(erros) == 1


@pytest.mark.todo
def test_detecta_conexao_para_si_mesmo():
    erros = validar_mapa(_mapa([("A", 0, 0)], [("A", "A")]))
    assert len(erros) == 1


@pytest.mark.todo
def test_detecta_ponto_fora_da_imagem():
    erros = validar_mapa(_mapa([("A", 150, 0)], [], largura=100))
    assert len(erros) == 1


def test_penalidade_muda_o_caminho_mas_nao_a_distancia_mostrada():
    """O castigo de um trecho só entra na escolha: a distância devolvida é sempre a real."""
    from app.schemas.mapa import Conexao, Imagem, Mapa, Ponto
    from app.services.roteamento import menor_caminho

    pontos = [Ponto(id=i, tipo="passagem", nome=i, x=x, y=y) for i, x, y in
              [("A", 0, 0), ("B", 100, 0), ("C", 50, 60)]]
    img = Imagem(arquivo="x.webp", largura=200, altura=100, metros_por_pixel=1.0)
    direto = Conexao(de="A", para="B", distancia_m=100)
    volta = [Conexao(de="A", para="C", distancia_m=70), Conexao(de="C", para="B", distancia_m=70)]

    sem = Grafo(Mapa(imagem=img, pontos=pontos, conexoes=[direto, *volta]))
    assert menor_caminho(sem, "A", "B") == (["A", "B"], 100)

    com = Grafo(Mapa(imagem=img, pontos=pontos, conexoes=[direto.model_copy(update={"penalidade_m": 50}), *volta]))
    caminho, dist = menor_caminho(com, "A", "B")
    assert caminho == ["A", "C", "B"] and dist == 140  # 140 m reais (não 190)
    assert menor_caminho(com, "B", "A")[0] == ["B", "C", "A"]  # vale nos dois sentidos
