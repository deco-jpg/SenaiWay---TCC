"""Dependências compartilhadas pelos routers (injeção via Depends)."""
from functools import lru_cache

from app.config import get_settings
from app.services.grafo import Grafo, carregar_mapa
from app.services.armazenamento_remoto import UpstashRedis
from app.services.obstaculos import RepositorioObstaculos


@lru_cache
def get_grafo() -> Grafo:
    """O mapa é lido uma vez e fica em memória. Alterou o JSON? Reinicie o servidor."""
    return Grafo(carregar_mapa(get_settings().mapa_path))


@lru_cache
def get_obstaculos() -> RepositorioObstaculos:
    """Repositório dos obstáculos reportados (um só para o servidor inteiro)."""
    cfg = get_settings()
    remoto = UpstashRedis(cfg.upstash_url, cfg.upstash_token) if cfg.upstash_url and cfg.upstash_token else None
    return RepositorioObstaculos(cfg.obstaculos_path, remoto=remoto)
