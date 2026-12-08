"""Armazenamento externo (Upstash Redis, via API REST) para os avisos de obstáculos.

Por que existe: na Vercel cada requisição pode cair numa instância diferente do servidor e o disco
(/tmp) é local e temporário. Gravar em arquivo faz o aviso "sumir" ao recarregar a página. Guardando
num serviço externo, todas as instâncias enxergam os mesmos avisos e eles não se perdem.

Usa só a biblioteca padrão (urllib), então não precisa de dependência nova.
"""
from __future__ import annotations

import json
import logging
import urllib.request

logger = logging.getLogger("uvicorn.error")


class ErroArmazenamento(Exception):
    pass


class UpstashRedis:
    """Guarda um único texto (o JSON dos avisos) numa chave do Redis."""

    def __init__(self, url: str, token: str, chave: str = "senaiway:obstaculos", timeout: float = 5.0):
        self._url = url.rstrip("/")
        self._token = token
        self.chave = chave
        self._timeout = timeout

    def _comando(self, *partes: str):
        req = urllib.request.Request(
            self._url,
            data=json.dumps(list(partes)).encode("utf-8"),
            headers={"Authorization": f"Bearer {self._token}", "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as resp:  # noqa: S310 (URL vem da config)
                corpo = json.loads(resp.read().decode("utf-8"))
        except (OSError, ValueError) as erro:
            raise ErroArmazenamento(str(erro)) from erro
        if "error" in corpo:
            raise ErroArmazenamento(corpo["error"])
        return corpo.get("result")

    def ler(self) -> str | None:
        return self._comando("GET", self.chave)

    def gravar(self, texto: str) -> None:
        self._comando("SET", self.chave, texto)
