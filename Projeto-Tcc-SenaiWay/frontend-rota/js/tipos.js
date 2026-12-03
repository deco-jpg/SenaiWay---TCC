/**
 * Tipos de problema que a pessoa pode reportar num trecho da rota.
 * Os `id` são os mesmos aceitos pela API (campo `tipo` de POST /obstaculos).
 * `icone` é o conteúdo de um <svg viewBox="0 0 24 24"> de traço (24x24).
 */
export const TIPOS = [
  { id: "obra", rotulo: "Obra ou reforma",
    icone: '<path d="M12 3 2 21h20L12 3zM12 10v5M12 18v.5"/>' },
  { id: "bloqueio", rotulo: "Passagem bloqueada",
    icone: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>' },
  { id: "obstaculo", rotulo: "Obstáculo no caminho",
    icone: '<rect x="4" y="8" width="16" height="10" rx="2"/><path d="M8 8V5h8v3"/>' },
  { id: "piso_molhado", rotulo: "Piso molhado ou alagado",
    icone: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>' },
  { id: "piso_danificado", rotulo: "Piso danificado",
    icone: '<path d="M3 14l4-3 3 3 4-4 3 3 4-2M3 19h18"/>' },
  { id: "acesso", rotulo: "Rampa ou acesso comprometido",
    icone: '<circle cx="10" cy="5" r="2"/><path d="M10 8v6h5l3 5M10 11h5M7 20a5 5 0 0 1 3-9"/>' },
  { id: "aglomeracao", rotulo: "Aglomeração",
    icone: '<circle cx="8" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M2 20c0-4 3-6 6-6s6 2 6 6M15 14c3 0 7 1 7 5"/>' },
  { id: "iluminacao", rotulo: "Iluminação ruim",
    icone: '<path d="M20 14A8 8 0 1 1 10 4a6.5 6.5 0 0 0 10 10z"/>' },
  { id: "outro", rotulo: "Outro",
    icone: '<path d="M4 20l1-4L16 5l3 3L8 19l-4 1zM14 7l3 3"/>' },
];

const PORID = new Map(TIPOS.map((t) => [t.id, t]));

/** Tipo pelo id; ids desconhecidos (ou avisos antigos, sem tipo) viram "outro". */
export const tipoPorId = (id) => PORID.get(id) ?? PORID.get("outro");

/** SVG pronto (string) do ícone de um tipo. */
export const iconeSvg = (id, tamanho = 22) =>
  `<svg width="${tamanho}" height="${tamanho}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
  `stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${tipoPorId(id).icone}</svg>`;

/** "Obra ou reforma", ou "Obra ou reforma: tapume na calçada" quando há detalhes. Texto puro. */
export function rotuloObstaculo(o) {
  const base = tipoPorId(o.tipo).rotulo;
  const detalhe = (o.descricao ?? "").trim();
  if (!detalhe) return base;
  return o.tipo === "outro" || !o.tipo ? detalhe : `${base}: ${detalhe}`;
}
