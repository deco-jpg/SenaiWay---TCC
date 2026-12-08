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


# --------------------------------------------------- armazenamento externo (Vercel)

class _RemotoFalso:
    """Faz o papel do Redis: um texto compartilhado por todas as 'instâncias' do servidor."""

    def __init__(self):
        self.texto = None
        self.falhar = False

    def ler(self):
        from app.services.armazenamento_remoto import ErroArmazenamento
        if self.falhar:
            raise ErroArmazenamento("fora do ar")
        return self.texto

    def gravar(self, texto):
        from app.services.armazenamento_remoto import ErroArmazenamento
        if self.falhar:
            raise ErroArmazenamento("fora do ar")
        self.texto = texto


def test_duas_instancias_enxergam_os_mesmos_avisos(grafo):
    """O bug da demonstração: o aviso criado numa instância some ao recarregar em outra."""
    from app.services.obstaculos import RepositorioObstaculos
    remoto = _RemotoFalso()
    instancia_1, instancia_2 = RepositorioObstaculos(remoto=remoto), RepositorioObstaculos(remoto=remoto)

    o, novo = instancia_1.criar(grafo, "A", "X", "Poça no corredor")
    assert novo
    assert [x.id for x in instancia_2.ativos()] == [o.id]          # a outra instância vê
    instancia_2.responder(o.id, False)
    assert instancia_1.responder(o.id, False)[1] is True            # 2 negativas (uma de cada) removem
    assert instancia_2.ativos() == []


def test_armazenamento_externo_fora_do_ar_nao_derruba_a_api(grafo):
    from app.services.obstaculos import RepositorioObstaculos
    remoto = _RemotoFalso()
    repo = RepositorioObstaculos(remoto=remoto)
    repo.criar(grafo, "A", "X", "Obra")
    remoto.falhar = True
    assert len(repo.ativos()) == 1                                  # mostra o último estado conhecido
    repo.criar(grafo, "A", "C", "Poça")                             # não lança erro


def test_upstash_fala_o_protocolo_rest(grafo):
    """Sobe um servidor HTTP de mentira que imita a API REST do Upstash e usa a classe de verdade."""
    import json
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    from app.services.armazenamento_remoto import UpstashRedis
    from app.services.obstaculos import RepositorioObstaculos

    dados, recebidos = {}, []

    class Falso(BaseHTTPRequestHandler):
        def do_POST(self):
            cmd = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            recebidos.append((self.headers["Authorization"], cmd[0]))
            if cmd[0] == "SET":
                dados[cmd[1]] = cmd[2]
                resp = {"result": "OK"}
            else:
                resp = {"result": dados.get(cmd[1])}
            corpo = json.dumps(resp).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(corpo)))
            self.end_headers()
            self.wfile.write(corpo)

        def log_message(self, *a):
            pass

    servidor = HTTPServer(("127.0.0.1", 0), Falso)
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    try:
        url = f"http://127.0.0.1:{servidor.server_port}"
        a = RepositorioObstaculos(remoto=UpstashRedis(url, "segredo"))
        b = RepositorioObstaculos(remoto=UpstashRedis(url, "segredo"))
        o, _ = a.criar(grafo, "A", "X", "Obra no corredor")
        assert [x.descricao for x in b.ativos()] == ["Obra no corredor"]
        assert {auth for auth, _ in recebidos} == {"Bearer segredo"}
        assert {"GET", "SET"} <= {c for _, c in recebidos}
        assert o.id in dados["senaiway:obstaculos"]
    finally:
        servidor.shutdown()
