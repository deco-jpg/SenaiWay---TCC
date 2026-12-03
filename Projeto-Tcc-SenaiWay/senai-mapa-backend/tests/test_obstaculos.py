"""Obstáculos reportados pelos usuários: criar, confirmar e sair do mapa (2 negativas)."""


def _reportar(client, de="A", para="X", descricao="Poça grande no corredor"):
    return client.post("/obstaculos", json={"de": de, "para": para, "descricao": descricao})


def _responder(client, obstaculo_id, ainda_existe):
    return client.post(f"/obstaculos/{obstaculo_id}/confirmacao", json={"ainda_existe": ainda_existe})


def test_comeca_sem_obstaculos(client):
    assert client.get("/obstaculos").json() == []


def test_reportar_cria_no_meio_do_trecho(client):
    r = _reportar(client)
    assert r.status_code == 201
    o = r.json()
    assert (o["x"], o["y"]) == (5.0, 0.0)  # meio de A(0,0) e X(10,0)
    assert o["descricao"] == "Poça grande no corredor"
    assert [x["id"] for x in client.get("/obstaculos").json()] == [o["id"]]


def test_reportar_aceita_minuscula(client):
    assert _reportar(client, "a", "x").status_code == 201


def test_trecho_que_nao_existe_422(client):
    assert _reportar(client, "A", "B").status_code == 422  # A e B não são vizinhos


def test_ponto_inexistente_404(client):
    assert _reportar(client, "A", "Q").status_code == 404


def test_descricao_curta_demais_422(client):
    assert _reportar(client, descricao="ab").status_code == 422


def test_aviso_repetido_no_mesmo_trecho_conta_como_confirmacao(client):
    primeiro = _reportar(client).json()
    segundo = _reportar(client, "X", "A", "Outro aviso")  # mesmo trecho, sentido inverso
    assert segundo.status_code == 200
    assert segundo.json()["id"] == primeiro["id"]
    assert segundo.json()["confirmacoes"] == 1
    assert len(client.get("/obstaculos").json()) == 1


def test_duas_negativas_seguidas_tiram_do_mapa(client):
    oid = _reportar(client).json()["id"]

    primeira = _responder(client, oid, False).json()
    assert primeira == {"removido": False, "confirmacoes": 0, "negativas": 1}
    assert len(client.get("/obstaculos").json()) == 1

    segunda = _responder(client, oid, False).json()
    assert segunda["removido"] is True
    assert client.get("/obstaculos").json() == []


def test_resposta_afirmativa_zera_as_negativas(client):
    oid = _reportar(client).json()["id"]
    _responder(client, oid, False)
    depois_do_sim = _responder(client, oid, True).json()
    assert depois_do_sim == {"removido": False, "confirmacoes": 1, "negativas": 0}
    # uma negativa só, de novo: ainda não sai
    assert _responder(client, oid, False).json()["removido"] is False
    assert len(client.get("/obstaculos").json()) == 1


def test_responder_obstaculo_removido_ou_inexistente_404(client):
    assert _responder(client, "naoexiste", True).status_code == 404
    oid = _reportar(client).json()["id"]
    _responder(client, oid, False)
    _responder(client, oid, False)
    assert _responder(client, oid, False).status_code == 404


def test_obstaculos_sobrevivem_a_reinicio(grafo, tmp_path):
    from app.services.obstaculos import RepositorioObstaculos

    caminho = tmp_path / "o.json"
    RepositorioObstaculos(caminho).criar(grafo, "A", "X", "Obra no corredor")
    assert [o.descricao for o in RepositorioObstaculos(caminho).ativos()] == ["Obra no corredor"]


# ---------------------------------------------------------------- tipo do problema


def _reportar_tipo(client, tipo=None, descricao=None, de="A", para="X"):
    corpo = {"de": de, "para": para}
    if tipo is not None:
        corpo["tipo"] = tipo
    if descricao is not None:
        corpo["descricao"] = descricao
    return client.post("/obstaculos", json=corpo)


def test_sem_tipo_vale_outro(client):
    """Clientes antigos (sem `tipo`) continuam funcionando."""
    o = _reportar(client).json()
    assert o["tipo"] == "outro"


def test_tipo_sem_descricao_e_aceito(client):
    r = _reportar_tipo(client, "obra")
    assert r.status_code == 201
    assert r.json()["tipo"] == "obra"
    assert r.json()["descricao"] == ""


def test_tipo_com_detalhes(client):
    o = _reportar_tipo(client, "piso_molhado", "  Poça perto da escada  ").json()
    assert (o["tipo"], o["descricao"]) == ("piso_molhado", "Poça perto da escada")


def test_outro_exige_descricao(client):
    assert _reportar_tipo(client, "outro").status_code == 422
    assert _reportar_tipo(client, "outro", "ab").status_code == 422
    assert _reportar_tipo(client, "outro", "Cachorro dormindo").status_code == 201


def test_tipo_invalido_422(client):
    assert _reportar_tipo(client, "alien", "teste aqui").status_code == 422


def test_descricao_longa_demais_422(client):
    assert _reportar_tipo(client, "obra", "x" * 201).status_code == 422


def test_todos_os_tipos_da_api_sao_aceitos(client):
    from typing import get_args

    from app.schemas.obstaculo import TipoObstaculo

    tipos = get_args(TipoObstaculo)
    assert len(tipos) == 9
    for i, tipo in enumerate(tipos):
        # um trecho diferente por tipo não existe no mini-mapa; usa o mesmo e confere só o status
        r = _reportar_tipo(client, tipo, "detalhe do problema")
        assert r.status_code in (200, 201), tipo


def test_aviso_repetido_mantem_o_tipo_do_primeiro(client):
    primeiro = _reportar_tipo(client, "obra").json()
    segundo = _reportar_tipo(client, "bloqueio", de="X", para="A").json()
    assert segundo["id"] == primeiro["id"]
    assert segundo["tipo"] == "obra"


def test_arquivo_antigo_sem_tipo_ainda_carrega(tmp_path):
    import json

    from app.services.obstaculos import RepositorioObstaculos

    caminho = tmp_path / "obstaculos.json"
    caminho.write_text(json.dumps([{
        "id": "abc12345", "de": "A", "para": "X", "x": 5.0, "y": 0.0,
        "descricao": "Obra antiga", "criado_em": "2026-01-01T00:00:00+00:00",
        "atualizado_em": "2026-01-01T00:00:00+00:00", "confirmacoes": 0, "negativas": 0,
        "ativo": True, "removido_em": None,
    }]), encoding="utf-8")
    [o] = RepositorioObstaculos(caminho).ativos()
    assert o.tipo == "outro"
