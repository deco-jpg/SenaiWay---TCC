# Contrato da API (para o time do front)

Base: `http://127.0.0.1:8000`. Documentação interativa em `/docs`.

Um front de referência que já consome tudo isto está em `frontend-rota/` (na raiz do repositório) e é servido pela própria API em `/`.

## Fluxo da tela

1. O QR abre `FRONTEND_URL/?origem=A`. Ler `origem` da query string.
2. Ao carregar: `GET /mapa` e `GET /blocos`.
3. Usuário escolhe o destino: `GET /rotas?origem=A&destino=L`.
4. Desenhar `pontos` como linha sobre a imagem `/static/{arquivo}`.

## Coordenadas: use SVG com viewBox

As coordenadas `x, y` estão em **pixels da imagem** (`largura` x `altura` de `/mapa`), com origem no canto superior esquerdo e y para baixo.

Com `<svg viewBox="0 0 {largura} {altura}">`, a imagem de fundo e a rota usam essas coordenadas **diretamente**, e o navegador escala tudo junto. Não é preciso fazer conta de escala.

```html
<svg viewBox="0 0 1782 3586">
  <image href="/static/ortofoto_reduzida.webp" width="1782" height="3586"/>
  <polyline points="394,1840 394,1945 460,1945 ..." fill="none" stroke="#1a73e8" stroke-width="7"
            vector-effect="non-scaling-stroke"/>
</svg>
```

Zoom e arraste = mudar o `viewBox`. Ver `frontend-rota/js/mapa.js`.

## Endpoints

### `GET /mapa`
```json
{ "arquivo": "ortofoto_reduzida.webp", "largura": 1782, "altura": 3586, "metros_por_pixel": 0.08 }
```

### `GET /static/{arquivo}`
A imagem de fundo (WebP, ~1,5 MB; a área fora do campus está borrada na própria foto). Também serve `/static/mapa_virtualizado.svg`: o mesmo campus desenhado em vetor (prédios e áreas verdes), na **mesma proporção e coordenadas** da ortofoto (viewBox `0 0 1782 3586`), que o front oferece como alternativa ao satélite.

### `GET /blocos`
Todos os **destinos** (blocos e locais), em ordem alfabética do nome. Passagens não aparecem.
```json
[
  { "id": "AUD", "tipo": "local", "nome": "Auditório", "x": 850, "y": 1505, "descricao": null },
  { "id": "A",   "tipo": "bloco", "nome": "Bloco A",   "x": 394, "y": 1840, "descricao": null }
]
```

### `GET /rotas?origem=A&destino=L&acessivel=false`
```json
{
  "origem": "A", "destino": "L",
  "distancia_m": 150.4, "tempo_estimado_min": 2.0,
  "acessivel": true,
  "pontos": [
    { "id": "A",  "nome": "Bloco A", "x": 394, "y": 1840 },
    { "id": "V1", "nome": "Via principal (Bloco A)", "x": 394, "y": 1945 },
    "...",
    { "id": "L",  "nome": "Bloco L", "x": 1580, "y": 2512 }
  ],
  "passos": []
}
```
`acessivel` é `true` quando nenhum trecho da rota tem escada ou degrau (conexões com `acessivel: false`). Com `acessivel=true` na URL, a API só usa trechos sem escada: se o destino só tem acesso por escada (ex.: Bloco I), responde **422**.

`passos` fica vazio até alguém implementar `gerar_passos()` (desafio). Enquanto isso, o front monta os passos a partir dos nomes das passagens.

| Status | Quando |
|---|---|
| 200 | rota encontrada |
| 404 | origem ou destino não existe |
| 422 | não há caminho (ou parâmetro faltando) |
| 501 | função do back-end ainda não implementada (`NotImplementedError`) |

### Obstáculos reportados pelos usuários

Um obstáculo fica preso a um **trecho** (conexão entre dois pontos). A posição (`x`, `y`) é o meio do trecho.

| Endpoint | O que faz |
|---|---|
| `GET /obstaculos` | Lista os obstáculos ativos |
| `POST /obstaculos` | Reporta um obstáculo. Corpo: `{ "de": "V1", "para": "V2", "tipo": "obra", "descricao": "Tapume na calçada" }`. `tipo` é opcional (sem ele vale `"outro"`) e é um de: `obra`, `bloqueio`, `obstaculo`, `piso_molhado`, `piso_danificado`, `acesso`, `aglomeracao`, `iluminacao`, `outro`. `descricao` (até 200 caracteres) é opcional, **exceto em `"outro"`**, que exige pelo menos 3. **201** se criou; **200** se já havia um aviso ativo no trecho (conta como "ainda existe" e mantém o tipo do primeiro aviso); **422** se `de`/`para` não são ligados, o `tipo` não existe ou a descrição não atende à regra acima; **404** se um ponto não existe. A resposta traz também o `tipo` |
| `POST /obstaculos/{id}/confirmacao` | Responde se o obstáculo ainda existe. Corpo: `{ "ainda_existe": false }`. Devolve `{ "removido", "confirmacoes", "negativas" }`. **404** se o obstáculo não existe ou já saiu do mapa |

Exemplo de `GET /obstaculos` (`tipo` vem sempre; avisos antigos, sem tipo, aparecem como `"outro"`):

```json
[
  {
    "id": "9f3a1c2e",
    "de": "V2",
    "para": "V3",
    "x": 318.0,
    "y": 1474.5,
    "tipo": "obra",
    "descricao": "Tapume na calçada",
    "criado_em": "2026-12-01T10:30:00Z",
    "atualizado_em": "2026-12-01T10:30:00Z",
    "confirmacoes": 0,
    "negativas": 0
  }
]
```

Regra de remoção: "ainda existe" zera a contagem; "não existe mais" soma 1; com **2 respostas "não existe mais" seguidas** o obstáculo sai do mapa (fica no arquivo como histórico, inativo).

Os dados ficam em `dados/obstaculos.json` (criado sozinho; muda com `OBSTACULOS_PATH` no `.env`). Em hospedagem de disco somente-leitura (ex.: Vercel) eles ficam só em memória ou em `/tmp` e **se perdem quando o servidor reinicia**: para uso real, troque `RepositorioObstaculos` por um banco de dados. Atenuação no front-end: quem reporta guarda uma cópia do aviso no próprio navegador (24 h), então ele não some para essa pessoa ao recarregar a página; para os demais usuários valem os avisos que o servidor mantiver.

### `GET /qrcodes/{id}.png`
Imagem PNG do QR do destino. Aponta para `FRONTEND_URL/?origem={id}`.
