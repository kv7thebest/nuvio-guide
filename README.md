# Nuvio Guide

Addon esportivo para Nuvio/Stremio. Os catálogos e metadados continuam sendo exclusivamente as partidas coletadas do Futebol na TV.

## Recursos

- Ao Vivo Agora!, Jogos de Hoje e Jogos de Amanhã.
- Metadados de partidas com equipes, competição, horário, estádio, pôster e canais.
- Endpoint dinâmico de streams por partida, executado em Cloudflare Workers.
- Integração desacoplada com provedores HTTP que exponham respostas Stremio/Nuvio no formato `{ "streams": [...] }`.

## Arquitetura

O scraper e o build existentes continuam responsáveis por gerar os catálogos e metadados em `addon/catalog/channel/` e `addon/meta/channel/`. O Worker não coleta partidas nem cria catálogos genéricos.

A rota dinâmica `/stream/channel/{matchId}.json`:

1. Lê o metadado estático da partida em `/meta/channel/{matchId}.json`.
2. Extrai exclusivamente os canais presentes nos links `channel` e `addon-channel` daquele metadado.
3. Normaliza os nomes e consulta o `channelMap` de cada provedor habilitado em `config/addon-providers.json`.
4. Consulta em paralelo os endpoints `/stream/{type}/{id}.json` de todos os provedores habilitados (Fenix TV e FrostStream), preservando o prefixo de caminho configurado em cada Secret.
5. Aceita somente URLs HTTP(S), remove URLs duplicadas e devolve `{ "streams": [] }` quando não há opções válidas.
6. Aplica timeout por requisição e cache na Cloudflare Cache API.

O Worker também aceita `/addon/stream/channel/{matchId}.json` para compatibilidade com caminhos antigos, mas a implantação recomendada com o diretório de assets configurado em `./addon` usa `/manifest.json`, `/catalog/... `, `/meta/...` e `/stream/...`.

## Configuração de provedores

Edite `config/addon-providers.json`. Cada item de `providers` aceita:

- `id`: identificador interno único.
- `name`: nome exibido no stream.
- `enabled`: ativa ou desativa o provedor.
- `baseUrlEnv`: nome da variável/Secret que contém a URL-base HTTPS.
- `timeoutMs`: timeout por consulta (limitado a 10 segundos).
- `cacheTtlSeconds`: TTL do cache da resposta agregada (limitado a 300 segundos).
- `streamType`: tipo do recurso stream no provedor (Fenix usa `tv`).
- `channelMap`: objeto cujas chaves são nomes normalizados dos canais e cujos valores são arrays de IDs no provedor; links `addon-channel` do próprio provedor usam os IDs exatos presentes nos metadados.

Exemplo de estrutura (o provedor permanece desabilitado até ser configurado):

```json
{
  "id": "example-provider",
  "name": "Example Provider",
  "enabled": false,
  "baseUrlEnv": "EXAMPLE_PROVIDER_BASE_URL",
  "timeoutMs": 2500,
  "cacheTtlSeconds": 15,
  "channelMap": {
    "ESPN": ["provider:espn-main"]
  }
}
```

Configure cada URL-base como Secret no ambiente Cloudflare, nunca no repositório. Para FrostStream, o nome exato é `FROSTSTREAM_ADDON_BASE_URL`; para manter o Fenix TV, continue usando `FENIX_ADDON_BASE_URL`:

```bash
npx wrangler secret put FENIX_ADDON_BASE_URL
npx wrangler secret put FROSTSTREAM_ADDON_BASE_URL
```

A URL-base de cada provedor deve ser HTTPS, sem query string ou fragmento. Se terminar em `/manifest.json`, o Worker remove somente esse sufixo e preserva o prefixo anterior (inclusive caminhos de usuário, como `/usr_...`). Em seguida acrescenta `/stream/{type}/{id}.json`. O provedor deve responder JSON no formato Stremio `{ "streams": [...] }`, contendo objetos com `url` HTTP(S) e, opcionalmente, `name`, `title`, `description` e `behaviorHints`. Para canais Fenix com IDs `tv:fenix:*`, `streamType` deve ser `tv`. O Worker registra diagnóstico sem URLs ou Secrets: IDs consultados, status HTTP, formato JSON, quantidade de streams e motivos de filtragem.

## Publicação no Cloudflare

O `wrangler.toml` publica o conteúdo de `addon/` como assets estáticos e executa o Worker nas rotas de stream.

```bash
npm ci
npm test
npm run validate:events
npm run build:addon-catalogs
npx wrangler deploy
```

Depois do deploy, configure no Nuvio o endereço do Worker terminado em `/manifest.json`. Catálogos, metadados e pôsteres são servidos pelos assets estáticos; somente o recurso `stream` passa pelo Worker.
