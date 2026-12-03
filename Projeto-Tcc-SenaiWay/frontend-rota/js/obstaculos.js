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
