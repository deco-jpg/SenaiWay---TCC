"""Deixa o desenho do mapa em vetor mais regular: cantos retos, paredes alinhadas, sem tremidos.

Lê o desenho ORIGINAL (scripts/mapa_virtualizado_original.svg), regulariza cada contorno dos
caminhos #predios e #verde e grava em app/data/mapa_virtualizado.svg (o que o app usa).
O caminho #fora (área fora do campus) não é alterado.

O que ele faz, contorno por contorno:
  1. tira os "degraus" e tremidos pequenos (arestas curtas);
  2. descobre a direção principal do prédio e encaixa as paredes nela (e as diagonais em 45°),
     refazendo os cantos como cruzamento das paredes já retas;
  3. alinha as fachadas de prédios vizinhos que olham para o mesmo lado (mesma coordenada).
Se um contorno regularizado fugir demais do original (área, sobreposição, auto-cruzamento), ele é
refeito com força menor ou mantido como estava. Usa só Python e Pillow.

Uso (a partir de senai-mapa-backend/):
    python scripts/regularizar_mapa_vetorial.py                 # força média (a usada hoje)
    python scripts/regularizar_mapa_vetorial.py --forca suave   # ou forte (distorce mais)
    python scripts/regularizar_mapa_vetorial.py --entrada outro.svg --saida novo.svg
Parta sempre do ORIGINAL (o padrão): regularizar várias vezes seguidas não melhora. Se o desenho
do mapa for refeito, salve o novo desenho por cima do scripts/mapa_virtualizado_original.svg
(com os caminhos verde, predios e fora) e rode o script de novo.
"""
import argparse
import math
import re
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

SAIDA_PADRAO = Path(__file__).resolve().parents[1] / "app" / "data" / "mapa_virtualizado.svg"
ENTRADA_PADRAO = Path(__file__).resolve().parent / "mapa_virtualizado_original.svg"

# passo_min: arestas menores que isso (px) são tratadas como tremido e somem
# tol_eixo / tol_diag: quantos graus uma parede pode estar torta para ser endireitada / virar 45°
# tol_global: prédios a até tantos graus dos eixos da imagem usam exatamente os eixos (0°/90°)
# agrupar: fachadas do mesmo lado a menos de tantos px viram a mesma linha
FORCAS = {
    "suave": dict(passo_min=5.0, tol_eixo=14.0, tol_diag=6.0, tol_global=5.0, agrupar=3.0),
    "media": dict(passo_min=7.0, tol_eixo=22.0, tol_diag=10.0, tol_global=8.0, agrupar=5.0),
    "forte": dict(passo_min=10.0, tol_eixo=30.0, tol_diag=12.0, tol_global=10.0, agrupar=8.0),
}
IOU_MIN = 0.80          # um contorno novo precisa cobrir pelo menos isso do original
DESLOC_MAX = 16.0       # um canto novo nunca fica a mais de 16 px (1,3 m) do canto original


# ------------------------------------------------------------------ geometria básica

def ler_aneis(d):
    aneis = []
    for sub in re.findall(r"M[^M]*", d):
        pts = [(float(x), float(y)) for x, y in re.findall(r"(-?\d+\.?\d*),(-?\d+\.?\d*)", sub)]
        if len(pts) > 1 and pts[0] == pts[-1]:
            pts.pop()
        if len(pts) >= 3:
            aneis.append(pts)
    return aneis


def escrever_aneis(aneis):
    def n(v):
        return str(int(round(v)))
    return "".join("M" + "L".join(f"{n(x)},{n(y)}" for x, y in r) + "Z" for r in aneis)


def area_assinada(r):
    return 0.5 * sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(r, r[1:] + r[:1]))


def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def dist_ponto_segmento(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = 0.0 if dx == dy == 0 else max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)))
    return dist(p, (a[0] + t * dx, a[1] + t * dy))


def douglas_peucker(r, eps):
    """Simplifica um anel fechado: ancora nos dois pontos mais distantes e simplifica cada lado."""
    n = len(r)
    if n <= 4:
        return r
    i = max(range(n), key=lambda k: dist(r[0], r[k]))

    def cadeia(pts):
        if len(pts) <= 2:
            return pts
        a, b = pts[0], pts[-1]
        k = max(range(1, len(pts) - 1), key=lambda j: dist_ponto_segmento(pts[j], a, b))
        if dist_ponto_segmento(pts[k], a, b) <= eps:
            return [a, b]
        return cadeia(pts[:k + 1])[:-1] + cadeia(pts[k:])

    return cadeia(r[:i + 1])[:-1] + cadeia(r[i:] + [r[0]])[:-1]


def tirar_arestas_curtas(r, passo_min):
    """Remove degraus: enquanto houver aresta menor que passo_min, funde as duas pontas no meio."""
    r = list(r)
    while len(r) > 4:
        n = len(r)
        i = min(range(n), key=lambda k: dist(r[k], r[(k + 1) % n]))
        if dist(r[i], r[(i + 1) % n]) >= passo_min:
            break
        j = (i + 1) % n
        meio = ((r[i][0] + r[j][0]) / 2, (r[i][1] + r[j][1]) / 2)
        r[i] = meio
        del r[j]
    return r


def angulo_dominante(r):
    """Direção principal das paredes, em graus (-45, 45], ponderada pelo comprimento (módulo 90°)."""
    sx = sy = 0.0
    for (x1, y1), (x2, y2) in zip(r, r[1:] + r[:1]):
        L = math.hypot(x2 - x1, y2 - y1)
        a = math.atan2(y2 - y1, x2 - x1)
        sx += L * math.cos(4 * a)
        sy += L * math.sin(4 * a)
    return math.degrees(math.atan2(sy, sx) / 4)


def dif_ang(a, b, mod):
    """Diferença a-b no intervalo [-mod/2, mod/2)."""
    return (a - b + mod / 2) % mod - mod / 2


# ------------------------------------------------------------------ regularização de um anel

def montar_linhas(r, p):
    """Uma 'parede' por aresta, com ângulo encaixado. Arestas seguidas de mesmo ângulo viram uma."""
    n = len(r)
    theta = angulo_dominante(r)
    if abs(theta) <= p["tol_global"]:
        theta = 0.0
    paredes = []
    for i in range(n):
        a, b = r[i], r[(i + 1) % n]
        L = dist(a, b)
        ang = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))  # direção real, -180..180
        d_eixo = dif_ang(ang, theta, 90.0)
        m = (ang - theta) % 90.0
        if abs(d_eixo) <= p["tol_eixo"]:
            novo = ang - d_eixo
        elif abs(m - 45.0) <= p["tol_diag"]:
            novo = ang - (m - 45.0)
        else:
            novo = ang
        paredes.append({"ang": novo % 360.0, "L": L, "pts": [a, b], "fim": (i + 1) % n,
                        "eixo": abs(d_eixo) <= p["tol_eixo"] and theta == 0.0})
    # funde seguidas com o mesmo ângulo (inclusive a última com a primeira)
    fundidas = []
    for w in paredes:
        if fundidas and abs(dif_ang(w["ang"], fundidas[-1]["ang"], 360.0)) < 1.0:
            u = fundidas[-1]
            u["pts"] += w["pts"]; u["L"] += w["L"]; u["fim"] = w["fim"]; u["eixo"] = u["eixo"] and w["eixo"]
        else:
            fundidas.append(dict(w))
    if len(fundidas) > 1 and abs(dif_ang(fundidas[0]["ang"], fundidas[-1]["ang"], 360.0)) < 1.0:
        u = fundidas.pop()
        f = fundidas[0]
        f["pts"] = u["pts"] + f["pts"]; f["L"] += u["L"]; f["eixo"] = f["eixo"] and u["eixo"]
        # o vértice que fecha a parede unida passa a ser o fim da (antiga) primeira
    for w in fundidas:
        # ponto de referência = média ponderada dos pontos das arestas (centro da parede)
        w["cx"] = sum(x for x, _ in w["pts"]) / len(w["pts"])
        w["cy"] = sum(y for _, y in w["pts"]) / len(w["pts"])
    return fundidas


def coordenada_eixo(w):
    """Para paredes horizontais devolve ('h', y); verticais ('v', x); senão None."""
    if not w["eixo"]:
        return None
    a = w["ang"] % 180.0
    if min(a, 180.0 - a) < 1.0:
        return ("h", w["cy"])
    if abs(a - 90.0) < 1.0:
        return ("v", w["cx"])
    return None


def lado_que_olha(w, sinal):
    """Para onde a parede 'olha' (normal que aponta para fora do prédio): ±1 no eixo perpendicular."""
    rad = math.radians(w["ang"])
    dx, dy = math.cos(rad), math.sin(rad)
    nx, ny = (dy, -dx) if sinal > 0 else (-dy, dx)
    return (1 if (ny if abs(dy) < 0.5 else nx) > 0 else -1)


def reta(w, coord=None):
    """Reta da parede como (nx, ny, c), com n·p = c. Se coord vier, fixa a posição da parede."""
    rad = math.radians(w["ang"])
    nx, ny = -math.sin(rad), math.cos(rad)
    horizontal, vertical = abs(nx) < 1e-9, abs(ny) < 1e-9
    if (horizontal or vertical) and coord is None:
        coord = round(w["cy"] if horizontal else w["cx"])   # parede reta: posição em pixel inteiro
    if coord is not None:
        px, py = (0.0, coord) if horizontal else (coord, 0.0)
    else:
        px, py = w["cx"], w["cy"]
    # (cos/sin de 90° e 180° não dão 0 exato: arredonda para o cruzamento sair em número inteiro)
    nx, ny = (round(nx) if abs(nx) < 1e-9 or abs(abs(nx) - 1) < 1e-9 else nx), (round(ny) if abs(ny) < 1e-9 or abs(abs(ny) - 1) < 1e-9 else ny)
    return nx, ny, nx * px + ny * py


def montar_anel(paredes, original, retas):
    """Cantos = cruzamento de paredes seguidas. Se não cruzarem bem, mantém o canto original."""
    n = len(paredes)
    novo, refs = [], []
    for i in range(n):
        j = (i + 1) % n
        a1, b1, c1 = retas[i]
        a2, b2, c2 = retas[j]
        det = a1 * b2 - a2 * b1
        ref = original[paredes[i]["fim"]]   # canto original entre as duas paredes
        refs.append(ref)
        if abs(det) < math.sin(math.radians(8)):
            novo.append(ref)
            continue
        p = ((c1 * b2 - c2 * b1) / det, (a1 * c2 - a2 * c1) / det)
        novo.append(p if dist(p, ref) <= DESLOC_MAX else ref)
    return novo, refs


def limpar(r):
    """Tira vértices repetidos e os que estão no meio de uma reta."""
    mudou = True
    while mudou and len(r) > 3:
        mudou = False
        n = len(r)
        for i in range(n):
            a, b, c = r[i - 1], r[i], r[(i + 1) % n]
            if dist(a, b) < 0.5:
                del r[i]; mudou = True; break
            v1 = (b[0] - a[0], b[1] - a[1]); v2 = (c[0] - b[0], c[1] - b[1])
            cruz = v1[0] * v2[1] - v1[1] * v2[0]
            if abs(cruz) < 1e-6 * max(1.0, dist(a, b) * dist(b, c)) or abs(cruz) / max(1e-9, dist(a, b) * dist(b, c)) < 0.017:
                if dist(a, c) > 0 and (v1[0] * v2[0] + v1[1] * v2[1]) > 0:  # mesma direção
                    del r[i]; mudou = True; break
    return r


def cruza_a_si_mesmo(r):
    return achar_cruzamento(r) is not None


def achar_cruzamento(r):
    """Índices (i, j) das duas arestas que se cruzam, ou None se o anel não se cruza."""
    n = len(r)

    def orient(p, q, s):
        return (q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0])

    for i in range(n):
        a, b = r[i], r[(i + 1) % n]
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            c, d = r[j], r[(j + 1) % n]
            if orient(a, b, c) * orient(a, b, d) < 0 and orient(c, d, a) * orient(c, d, b) < 0:
                return i, j
    return None


def reparar(novo, refs):
    """Se duas paredes se cruzam (ex.: fenda estreita), devolve só os cantos envolvidos ao original."""
    novo = list(novo)
    for _ in range(14):
        par = achar_cruzamento(novo)
        if par is None:
            return novo
        n = len(novo)
        for idx in {par[0], (par[0] + 1) % n, par[1], (par[1] + 1) % n}:
            novo[idx] = refs[idx]
    return novo if achar_cruzamento(novo) is None else None


def iou(r1, r2):
    xs = [x for x, _ in r1 + r2]; ys = [y for _, y in r1 + r2]
    x0, y0 = int(min(xs)) - 2, int(min(ys)) - 2
    w, h = int(max(xs)) - x0 + 3, int(max(ys)) - y0 + 3
    ims = []
    for r in (r1, r2):
        im = Image.new("1", (w, h), 0)
        ImageDraw.Draw(im).polygon([(x - x0, y - y0) for x, y in r], fill=1)
        ims.append(im)
    inter = sum(ImageChops.logical_and(*ims).histogram()[255:])
    uniao = sum(ImageChops.logical_or(*ims).histogram()[255:])
    return inter / uniao if uniao else 1.0


# ------------------------------------------------------------------ o processo todo

DIST_VIZINHA = 80.0     # só alinha fachadas separadas por menos que isso ao longo da parede (px, ~6 m)


def alinhar_fachadas(pre, todas, p):
    """Junta paredes retas parecidas, do MESMO lado, de contornos diferentes e próximos.
    Devolve {(anel, parede): coordenada}. Cada grupo é pequeno (nada de efeito dominó)."""
    grupos = {}
    for k, (r, paredes) in enumerate(zip(pre, todas)):
        sinal = 1 if area_assinada(r) > 0 else -1
        for idx, w in enumerate(paredes):
            ce = coordenada_eixo(w)
            if not ce:
                continue
            eixo, valor = ce
            xs = [x for x, _ in w["pts"]]; ys = [y for _, y in w["pts"]]
            lo, hi = (min(xs), max(xs)) if eixo == "h" else (min(ys), max(ys))
            grupos.setdefault((eixo, lado_que_olha(w, sinal)), []).append((valor, w["L"], k, idx, lo, hi))
    fixas = {}
    for itens in grupos.values():
        clusters = []
        for valor, L, k, idx, lo, hi in sorted(itens):
            melhor = None
            for c in clusters:
                media = c["sv"] / c["sl"]
                if (abs(valor - media) <= p["agrupar"]
                        and lo - c["hi"] <= DIST_VIZINHA and c["lo"] - hi <= DIST_VIZINHA
                        and max(c["vmax"], valor) - min(c["vmin"], valor) <= 1.5 * p["agrupar"]
                        and k not in c["aneis"]
                        and (melhor is None or abs(valor - media) < abs(valor - melhor["sv"] / melhor["sl"]))):
                    melhor = c
            if melhor is None:
                melhor = {"sv": 0.0, "sl": 0.0, "vmin": valor, "vmax": valor, "lo": lo, "hi": hi, "aneis": set(), "m": []}
                clusters.append(melhor)
            melhor["sv"] += valor * L; melhor["sl"] += L
            melhor["vmin"] = min(melhor["vmin"], valor); melhor["vmax"] = max(melhor["vmax"], valor)
            melhor["lo"] = min(melhor["lo"], lo); melhor["hi"] = max(melhor["hi"], hi)
            melhor["aneis"].add(k); melhor["m"].append((k, idx))
        for c in clusters:
            if len(c["m"]) > 1:   # cluster de uma parede só não precisa de alinhamento
                final = round(c["sv"] / c["sl"])
                for k, idx in c["m"]:
                    fixas[(k, idx)] = final
    return fixas


def tentar(orig, r, p, fixas_do_anel):
    """Regulariza um anel; devolve None se o resultado não for confiável."""
    paredes = montar_linhas(r, p)
    retas_ = [reta(w, fixas_do_anel.get(i)) for i, w in enumerate(paredes)]
    novo, refs = montar_anel(paredes, r, retas_)
    novo = reparar(novo, refs)
    if novo is None:
        return None
    novo = limpar(novo)
    if len(novo) < 3 or cruza_a_si_mesmo(novo):
        return None
    razao = abs(area_assinada(novo)) / max(1e-9, abs(area_assinada(orig)))
    if not 0.7 <= razao <= 1.4 or iou(orig, novo) < IOU_MIN:
        return None
    return novo


def regularizar_aneis(aneis, p):
    """(1) encontra as paredes de cada anel; (2) alinha fachadas vizinhas; (3) refaz os cantos.
    Cada anel tem até 4 tentativas antes de ficar como está."""
    pre = []
    for r in aneis:
        s = tirar_arestas_curtas(douglas_peucker(r, 1.5), p["passo_min"])
        pre.append(s if len(s) >= 3 else r)
    todas = [montar_linhas(r, p) for r in pre]
    fixas = alinhar_fachadas(pre, todas, p)

    saida, falhas = [], 0
    for k, (orig, r) in enumerate(zip(aneis, pre)):
        meus = {i: v for (kk, i), v in fixas.items() if kk == k}
        # com alinhamento -> sem alinhamento -> no ângulo próprio do prédio (se ele é inclinado de
        # verdade, como os galpões compridos, encostar nos eixos da imagem o deforma) -> força suave
        novo = (tentar(orig, r, p, meus) or tentar(orig, r, p, {})
                or tentar(orig, r, dict(p, tol_global=0.0), {}) or tentar(orig, r, FORCAS["suave"], {}))
        if novo is None:
            falhas += 1
            novo = r
        saida.append(novo)
    return saida, falhas


def pct_eixo(aneis):
    tot = alinhado = 0.0
    for r in aneis:
        for (x1, y1), (x2, y2) in zip(r, r[1:] + r[:1]):
            L = math.hypot(x2 - x1, y2 - y1)
            a = math.degrees(math.atan2(y2 - y1, x2 - x1)) % 90.0
            tot += L
            if min(a, 90.0 - a) <= 1.0:
                alinhado += L
    return 100.0 * alinhado / tot if tot else 0.0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--entrada", type=Path, default=ENTRADA_PADRAO, help="desenho original (padrão: scripts/mapa_virtualizado_original.svg)")
    ap.add_argument("--saida", type=Path, default=SAIDA_PADRAO, help="onde gravar (padrão: app/data/mapa_virtualizado.svg)")
    ap.add_argument("--forca", choices=FORCAS, default="media")
    args = ap.parse_args()
    p = FORCAS[args.forca]

    svg = args.entrada.read_text(encoding="utf-8")
    for pid in ("predios", "verde"):
        m = re.search(rf'(<path id="{pid}" d=")([^"]*)(")', svg)
        if not m:
            print(f"[{pid}] caminho não encontrado, pulei")
            continue
        antes = ler_aneis(m.group(2))
        depois, falhas = regularizar_aneis(antes, p)
        svg = svg[:m.start(2)] + escrever_aneis(depois) + svg[m.end(2):]
        print(f"[{pid}] {len(antes)} contornos | vértices {sum(map(len, antes))} -> {sum(map(len, depois))} | "
              f"paredes em 0°/90°: {pct_eixo(antes):.0f}% -> {pct_eixo(depois):.0f}% | mantidos sem encaixar: {falhas}")
    args.saida.write_text(svg, encoding="utf-8")
    print("Gravado em", args.saida)


if __name__ == "__main__":
    main()
