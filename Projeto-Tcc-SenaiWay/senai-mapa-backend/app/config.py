"""Configurações lidas do ambiente (.env)."""
import os
from functools import lru_cache
from pathlib import Path

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


def _caminho_obstaculos() -> Path:
    """Onde ficam os obstáculos reportados. Na Vercel só dá para gravar em /tmp (some ao reiniciar)."""
    if os.environ.get("VERCEL"):
        return Path("/tmp/obstaculos.json")
    return Path(__file__).resolve().parents[1] / "dados" / "obstaculos.json"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # O QR code aponta para esta URL. Com o front servido pela própria API, é a URL da API.
    # Para testar no celular: use o IP da máquina na rede (ex.: http://192.168.0.10:8000).
    frontend_url: str = "http://localhost:8000"
    cors_origins: str = "http://localhost:5173,http://localhost:8000"
    mapa_path: Path = Path(__file__).parent / "data" / "mapa.json"
    # Obstáculos reportados pelos usuários (arquivo JSON criado sozinho; veja services/obstaculos.py)
    obstaculos_path: Path = Field(default_factory=_caminho_obstaculos)
    # Armazenamento externo dos avisos (Upstash Redis). Necessário na Vercel: sem ele os avisos ficam
    # em /tmp e somem. A integração "Upstash Redis" do Vercel já cria estas variáveis sozinha.
    upstash_url: str = Field(default="", validation_alias=AliasChoices(
        "UPSTASH_REDIS_REST_URL", "KV_REST_API_URL"))
    upstash_token: str = Field(default="", validation_alias=AliasChoices(
        "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_TOKEN"))
    # Front-end de referência servido em "/". Se a pasta não existir, a API sobe sem ele.
    frontend_dir: Path = Path(__file__).resolve().parents[2] / "frontend-rota"

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
