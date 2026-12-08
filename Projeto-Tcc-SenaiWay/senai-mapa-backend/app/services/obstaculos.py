"""Obstáculos reportados pelos usuários (poça, obra, porta fechada, entulho...).

Regras:
  * um obstáculo fica preso a um TRECHO do mapa (a conexão entre dois pontos);
  * quando alguém abre uma rota que passa por esse trecho, o app pergunta
    "ainda existe?";
  * "ainda existe" zera a contagem de negativas; "não existe mais" soma 1;
  * com NEGATIVAS_PARA_REMOVER respostas "não existe mais" seguidas, o
    obstáculo sai do mapa (fica guardado no arquivo como histórico, inativo).

Os dados ficam num arquivo JSON (OBSTACULOS_PATH). Se o arquivo não puder ser
gravado (ex.: hospedagem com disco somente-leitura), o serviço continua
funcionando só em memória, e os avisos se perdem quando o servidor reinicia.

Em hospedagem serverless (Vercel) o arquivo não serve: cada requisição pode cair numa
instância diferente. Nesse caso configure um armazenamento externo (`remoto`, ver
armazenamento_remoto.py): os avisos passam a ser lidos e gravados lá a cada operação.

Este módulo é Python puro (sem FastAPI/pydantic) para ser fácil de testar.
"""
from __future__ import annotations

import json
import logging
import os
import secrets
import threading
from dataclasses import asdict, dataclass, replace
from datetime import datetime, timezone
from pathlib import Path
from typing import TYPE_CHECKING

from app.services.armazenamento_remoto import ErroArmazenamento
from app.services.erros import ObstaculoNaoEncontrado, TrechoInexistente

if TYPE_CHECKING:
    from app.services.grafo import Grafo

logger = logging.getLogger("uvicorn.error")

NEGATIVAS_PARA_REMOVER = 2


def _agora() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@dataclass
class Obstaculo:
    id: str
    de: str
    para: str
    x: float
    y: float
    descricao: str
    criado_em: str
    atualizado_em: str
    confirmacoes: int = 0  # respostas "ainda existe" (e avisos repetidos no mesmo trecho)
    negativas: int = 0     # respostas "não existe mais" seguidas
    ativo: bool = True
    removido_em: str | None = None
    tipo: str = "outro"  # obra, bloqueio, piso_molhado... (avisos antigos, sem tipo, valem "outro")

    @property
    def trecho(self) -> frozenset[str]:
        return frozenset((self.de, self.para))


class RepositorioObstaculos:
    def __init__(self, caminho: Path | str | None = None, remoto=None):
        self._caminho = Path(caminho) if caminho else None
        self._remoto = remoto  # objeto com ler() -> str | None e gravar(texto); sobrepõe o arquivo
        self._lock = threading.RLock()
        self._itens: dict[str, Obstaculo] = {}
        self._carregar()

    def _sincronizar(self) -> None:
        """Com armazenamento externo, outra instância pode ter mudado os dados: relê antes de agir."""
        if self._remoto is not None:
            self._carregar()

    # ------------------------------------------------------------ arquivo

    def _carregar(self) -> None:
        if self._remoto is not None:
            try:
                texto = self._remoto.ler()
                bruto = json.loads(texto) if texto else []
                self._itens = {d["id"]: Obstaculo(**d) for d in bruto}
            except (ErroArmazenamento, ValueError, TypeError, KeyError) as erro:
                # não apaga o que já está em memória: melhor mostrar o último estado conhecido
                logger.warning("obstáculos: não consegui ler do armazenamento externo (%s)", erro)
            return
        if not self._caminho or not self._caminho.exists():
            return
        try:
            bruto = json.loads(self._caminho.read_text(encoding="utf-8"))
            self._itens = {d["id"]: Obstaculo(**d) for d in bruto}
        except (OSError, ValueError, TypeError, KeyError) as erro:
            logger.warning("obstáculos: não consegui ler %s (%s); começando vazio", self._caminho, erro)
            self._itens = {}

    def _salvar(self) -> None:
        if self._remoto is not None:
            try:
                self._remoto.gravar(json.dumps([asdict(o) for o in self._itens.values()], ensure_ascii=False))
            except ErroArmazenamento as erro:
                logger.warning("obstáculos: não consegui gravar no armazenamento externo (%s)", erro)
            return
        if not self._caminho:
            return
        try:
            self._caminho.parent.mkdir(parents=True, exist_ok=True)
            texto = json.dumps([asdict(o) for o in self._itens.values()], ensure_ascii=False, indent=1)
            temporario = self._caminho.with_name(self._caminho.name + ".tmp")
            temporario.write_text(texto, encoding="utf-8")
            os.replace(temporario, self._caminho)  # troca atômica: nunca deixa o arquivo pela metade
        except OSError as erro:
            logger.warning("obstáculos: não consegui gravar %s (%s); seguindo só em memória", self._caminho, erro)

    # ------------------------------------------------------------ consultas

    def ativos(self) -> list[Obstaculo]:
        with self._lock:
            self._sincronizar()
            ativos = [replace(o) for o in self._itens.values() if o.ativo]
        return sorted(ativos, key=lambda o: o.criado_em)

    # ------------------------------------------------------------ ações

    def criar(
        self, grafo: Grafo, de: str, para: str, descricao: str = "", tipo: str = "outro"
    ) -> tuple[Obstaculo, bool]:
        """Registra um obstáculo no trecho de -> para.

        Devolve (obstáculo, novo). Se já existe um obstáculo ativo nesse trecho,
        o aviso conta como "ainda existe" para ele e `novo` é False.
        Lança PontoNaoEncontrado ou TrechoInexistente se o trecho não existir.
        """
        a, b = grafo.ponto(de), grafo.ponto(para)
        if a.id == b.id or not grafo.trecho_existe(a.id, b.id):
            raise TrechoInexistente(de, para)
        descricao = " ".join(descricao.split())

        with self._lock:
            self._sincronizar()
            trecho = frozenset((a.id, b.id))
            existente = next((o for o in self._itens.values() if o.ativo and o.trecho == trecho), None)
            if existente:
                existente.confirmacoes += 1
                existente.negativas = 0
                existente.atualizado_em = _agora()
                self._salvar()
                return replace(existente), False

            novo_id = secrets.token_hex(4)
            while novo_id in self._itens:
                novo_id = secrets.token_hex(4)
            agora = _agora()
            novo = Obstaculo(
                id=novo_id, de=a.id, para=b.id,
                x=round((a.x + b.x) / 2, 1), y=round((a.y + b.y) / 2, 1),  # no meio do trecho
                descricao=descricao, criado_em=agora, atualizado_em=agora, tipo=tipo,
            )
            self._itens[novo.id] = novo
            self._salvar()
            return replace(novo), True

    def responder(self, obstaculo_id: str, ainda_existe: bool) -> tuple[Obstaculo, bool]:
        """Registra a resposta de alguém. Devolve (obstáculo, removido)."""
        with self._lock:
            self._sincronizar()
            o = self._itens.get(obstaculo_id)
            if o is None or not o.ativo:
                raise ObstaculoNaoEncontrado(obstaculo_id)
            agora = _agora()
            if ainda_existe:
                o.confirmacoes += 1
                o.negativas = 0
            else:
                o.negativas += 1
                if o.negativas >= NEGATIVAS_PARA_REMOVER:
                    o.ativo = False
                    o.removido_em = agora
            o.atualizado_em = agora
            self._salvar()
            return replace(o), not o.ativo
