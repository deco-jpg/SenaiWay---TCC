from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

# O que está acontecendo no trecho. O front mostra um rótulo e um ícone para cada um.
TipoObstaculo = Literal[
    "obra", "bloqueio", "obstaculo", "piso_molhado", "piso_danificado",
    "acesso", "aglomeracao", "iluminacao", "outro",
]
Descricao = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]


class ObstaculoIn(BaseModel):
    de: str = Field(examples=["V1"], description="Ponto de uma ponta do trecho")
    para: str = Field(examples=["V2"], description="Ponto da outra ponta (precisa estar ligado a `de`)")
    tipo: TipoObstaculo = Field(
        default="outro", description="O que está acontecendo. Opcional: sem ele, vale \"outro\"."
    )
    descricao: Descricao = Field(
        default="",
        examples=["Poça grande no meio do corredor"],
        description="Detalhes (opcional). Em \"outro\" é obrigatório, com 3 a 200 caracteres.",
    )

    @model_validator(mode="after")
    def _outro_precisa_de_descricao(self):
        if self.tipo == "outro" and len(self.descricao) < 3:
            raise ValueError('com o tipo "outro", descreva o problema com pelo menos 3 caracteres')
        return self


class ConfirmacaoIn(BaseModel):
    ainda_existe: bool


class ObstaculoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    de: str
    para: str
    x: float = Field(description="Posição no mapa (pixels da imagem): meio do trecho")
    y: float
    tipo: str = Field(description="Um dos valores de `TipoObstaculo`")
    descricao: str
    criado_em: datetime
    atualizado_em: datetime
    confirmacoes: int
    negativas: int = Field(description="Respostas 'não existe mais' seguidas. Com 2, o obstáculo sai do mapa.")


class RespostaConfirmacao(BaseModel):
    removido: bool = Field(description="True se esta resposta fez o obstáculo sair do mapa")
    confirmacoes: int
    negativas: int
