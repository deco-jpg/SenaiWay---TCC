/**
 * Funções puras sobre obstáculos reportados (sem DOM, fáceis de testar).
 * Um obstáculo fica preso a um TRECHO: a ligação entre dois pontos vizinhos do mapa.
 */

/** Chave do trecho, igual nos dois sentidos: ("V1","V2") e ("V2","V1") dão a mesma. */
export const chaveTrecho = (a, b) => [a, b].sort().join("|");

/** Obstáculos que ficam em algum trecho da rota, na ordem em que a pessoa passa por eles. */
export function obstaculosDaRota(rota, obstaculos) {
  if (!rota) return [];
  const ordem = new Map();
  rota.pontos.slice(1).forEach((p, i) => ordem.set(chaveTrecho(rota.pontos[i].id, p.id), i));
  return obstaculos
    .filter((o) => ordem.has(chaveTrecho(o.de, o.para)))
    .sort((a, b) => ordem.get(chaveTrecho(a.de, a.para)) - ordem.get(chaveTrecho(b.de, b.para)));
}

/** O obstáculo ativo que já está nesse trecho (nos dois sentidos), ou undefined. */
export const obstaculoNoTrecho = (obstaculos, de, para) =>
  obstaculos.find((o) => chaveTrecho(o.de, o.para) === chaveTrecho(de, para));

/** "agora há pouco", "há 5 min", "há 3 h", "há 2 dias". */
export function haQuanto(iso, agora = Date.now()) {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const seg = Math.max(0, Math.round((agora - t) / 1000));
  if (seg < 60) return "agora há pouco";
  const min = Math.round(seg / 60);
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "há 1 dia" : `há ${d} dias`;
}

// ------------------------------------------------- cópia no aparelho de quem reportou
//
// Em hospedagem serverless (Vercel) o servidor pode "esquecer" um aviso (reinício, outra instância).
// Para quem reportou não ver o próprio aviso sumir ao recarregar, o app guarda uma cópia no navegador
// (localStorage). O servidor sempre manda: a cópia só aparece quando o servidor não conhece o aviso.

export const CHAVE_AVISOS_LOCAIS = "senaiway:avisos-locais";
/** Uma cópia local vale por 24 h: depois disso some, para não ficar um aviso velho para sempre. */
export const VALIDADE_LOCAL_MS = 24 * 60 * 60 * 1000;
export const NEGATIVAS_PARA_REMOVER = 2; // igual ao servidor (services/obstaculos.py)

function armazenamento() {
  try { return globalThis.localStorage ?? null; } catch { return null; } // modo privado pode lançar erro
}

/** Cópias locais ainda válidas. Nunca lança erro: sem armazenamento ou com dado ruim, devolve []. */
export function lerLocais(agora = Date.now(), loja = armazenamento()) {
  try {
    const lista = JSON.parse(loja?.getItem(CHAVE_AVISOS_LOCAIS) ?? "[]");
    return Array.isArray(lista)
      ? lista.filter((o) => o && o.id && o.de && o.para && agora - (o.salvo_em ?? 0) < VALIDADE_LOCAL_MS)
      : [];
  } catch {
    return [];
  }
}

export function salvarLocais(locais, loja = armazenamento()) {
  try { loja?.setItem(CHAVE_AVISOS_LOCAIS, JSON.stringify(locais)); } catch { /* cheio ou bloqueado: segue sem cópia */ }
}

/** Guarda (ou atualiza) a cópia de um aviso, achado pelo id. */
export function guardarLocal(aviso, agora = Date.now(), loja = armazenamento()) {
  const resto = lerLocais(agora, loja).filter((o) => o.id !== aviso.id);
  salvarLocais([...resto, { ...aviso, salvo_em: agora }], loja);
}

export function removerLocal(id, agora = Date.now(), loja = armazenamento()) {
  salvarLocais(lerLocais(agora, loja).filter((o) => o.id !== id), loja);
}

/** Lista final para mostrar: tudo do servidor + cópias locais de trechos que o servidor não conhece. */
export function mesclarAvisos(doServidor, locais) {
  const trechos = new Set(doServidor.map((o) => chaveTrecho(o.de, o.para)));
  const ids = new Set(doServidor.map((o) => o.id));
  const extras = locais
    .filter((o) => !ids.has(o.id) && !trechos.has(chaveTrecho(o.de, o.para)))
    .map(({ salvo_em, ...o }) => o); // eslint-disable-line no-unused-vars
  return [...doServidor, ...extras];
}

/** Mesma regra do servidor aplicada à cópia local. Devolve { removido, confirmacoes, negativas } ou null. */
export function responderLocal(id, ainda_existe, agora = Date.now(), loja = armazenamento()) {
  const o = lerLocais(agora, loja).find((x) => x.id === id);
  if (!o) return null;
  const novo = { ...o };
  if (ainda_existe) {
    novo.confirmacoes += 1;
    novo.negativas = 0;
  } else {
    novo.negativas += 1;
  }
  novo.atualizado_em = new Date(agora).toISOString();
  const removido = novo.negativas >= NEGATIVAS_PARA_REMOVER;
  if (removido) removerLocal(id, agora, loja);
  else guardarLocal(novo, agora, loja);
  return { removido, confirmacoes: novo.confirmacoes, negativas: novo.negativas };
}

/** Depois de uma resposta aceita pelo servidor, deixa a cópia igual a ele (ou apaga se saiu do mapa). */
export function sincronizarLocal(id, resposta, agora = Date.now(), loja = armazenamento()) {
  const o = lerLocais(agora, loja).find((x) => x.id === id);
  if (!o) return;
  if (resposta.removido) removerLocal(id, agora, loja);
  else guardarLocal({ ...o, confirmacoes: resposta.confirmacoes, negativas: resposta.negativas }, agora, loja);
}
