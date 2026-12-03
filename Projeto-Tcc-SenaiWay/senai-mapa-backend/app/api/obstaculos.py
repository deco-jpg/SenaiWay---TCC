from fastapi import APIRouter, Depends, Response

from app.api.deps import get_grafo, get_obstaculos
from app.schemas.obstaculo import ConfirmacaoIn, ObstaculoIn, ObstaculoOut, RespostaConfirmacao
from app.services.grafo import Grafo
from app.services.obstaculos import RepositorioObstaculos

router = APIRouter(tags=["obstáculos"])


@router.get("/obstaculos", response_model=list[ObstaculoOut], summary="Obstáculos ativos no mapa")
def listar_obstaculos(repo: RepositorioObstaculos = Depends(get_obstaculos)):
    return repo.ativos()


@router.post(
    "/obstaculos",
    response_model=ObstaculoOut,
    status_code=201,
    summary="Reportar um obstáculo em um trecho",
)
def reportar_obstaculo(
    dados: ObstaculoIn,
    resposta: Response,
    grafo: Grafo = Depends(get_grafo),
    repo: RepositorioObstaculos = Depends(get_obstaculos),
):
    obstaculo, novo = repo.criar(
        grafo, dados.de.upper(), dados.para.upper(), dados.descricao, dados.tipo
    )
    if not novo:
        resposta.status_code = 200  # já existia um aviso nesse trecho: contou como "ainda existe"
    return obstaculo


@router.post(
    "/obstaculos/{obstaculo_id}/confirmacao",
    response_model=RespostaConfirmacao,
    summary="Responder se o obstáculo ainda existe",
)
def responder_obstaculo(
    obstaculo_id: str,
    corpo: ConfirmacaoIn,
    repo: RepositorioObstaculos = Depends(get_obstaculos),
):
    obstaculo, removido = repo.responder(obstaculo_id, corpo.ainda_existe)
    return RespostaConfirmacao(
        removido=removido, confirmacoes=obstaculo.confirmacoes, negativas=obstaculo.negativas
    )
