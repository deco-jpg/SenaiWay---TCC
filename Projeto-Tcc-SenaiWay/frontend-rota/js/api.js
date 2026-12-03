/**
 * Camada de acesso à API. Toda chamada HTTP do front passa por aqui.
 *
 * API_BASE vazio = mesma origem (front servido pela própria API em "/"). É o padrão e
 * funciona em localhost, no IP da rede (celular) e em qualquer deploy, sem configurar nada.
 * Se o front rodar separado (Vite, React...), defina antes de carregar os módulos:
 *   <script>window.API_BASE = "https://endereco-da-api";</script>
 */
export const API_BASE = window.API_BASE ?? "";
/** Erro com mensagem já pronta para mostrar ao usuário. */
export class ErroApi extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}

const MENSAGENS = {
  404: "Esse local não existe no mapa.",
  422: "Não existe caminho entre esses dois pontos.",
  501: "Essa função ainda não foi implementada no back-end.",
};

async function get(caminho) {
  let resp;
  try {
    resp = await fetch(API_BASE + caminho);
  } catch {
    throw new ErroApi(0, "Sem conexão com o servidor. Verifique a rede.");
  }
  if (!resp.ok) {
    throw new ErroApi(resp.status, MENSAGENS[resp.status] ?? `Erro ${resp.status} no servidor.`);
  }
  return resp.json();
}

const MENSAGENS_ENVIO = {
  404: "Esse obstáculo não existe mais no mapa.",
  422: "Não consegui registrar. Escolha o que está acontecendo (em \"Outro\", descreva com pelo menos 3 letras).",
};

async function enviar(caminho, corpo) {
  let resp;
  try {
    resp = await fetch(API_BASE + caminho, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
    });
  } catch {
    throw new ErroApi(0, "Sem conexão com o servidor. Verifique a rede.");
  }
  if (!resp.ok) {
    throw new ErroApi(resp.status, MENSAGENS_ENVIO[resp.status] ?? `Erro ${resp.status} no servidor.`);
  }
  return resp.json();
}

/** { arquivo, largura, altura, metros_por_pixel } */
export const buscarMapa = () => get("/mapa");

/** [{ id, tipo: "bloco" | "local", nome, x, y, descricao }] */
export const buscarDestinos = () => get("/blocos");

/** { origem, destino, distancia_m, tempo_estimado_min, pontos: [{id,nome,x,y}], passos } */
export const buscarRota = (origem, destino, acessivel = false) => {
  const qs = new URLSearchParams({ origem, destino, acessivel });
  return get(`/rotas?${qs}`);
};

/** [{ id, de, para, x, y, tipo, descricao, criado_em, confirmacoes, negativas }] obstáculos ativos */
export const buscarObstaculos = () => get("/obstaculos");

/**
 * Reporta um problema no trecho de -> para (pontos vizinhos do mapa).
 * `tipo`: um id de js/tipos.js; `descricao`: detalhes (opcional, exceto em "outro").
 */
export const reportarObstaculo = (de, para, tipo, descricao = "") =>
  enviar("/obstaculos", { de, para, tipo, descricao });

/** { removido, confirmacoes, negativas }. Duas respostas "não existe mais" seguidas removem o obstáculo. */
export const responderObstaculo = (id, ainda_existe) =>
  enviar(`/obstaculos/${encodeURIComponent(id)}/confirmacao`, { ainda_existe });

/** URL da imagem de fundo servida pela API. */
export const urlImagem = (arquivo) => `${API_BASE}/static/${arquivo}`;

/** Texto do SVG do mapa em vetor (alternativa à ortofoto; mesmas dimensões e coordenadas). */
export async function buscarMapaVetorial() {
  let r;
  try {
    r = await fetch(`${API_BASE}/static/mapa_virtualizado.svg`);
  } catch {
    throw new ErroApi(0, "Sem conexão com o servidor. Verifique a rede.");
  }
  if (!r.ok) throw new ErroApi(r.status, "Não consegui carregar o mapa simples.");
  return r.text();
}
