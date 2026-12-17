# Arquitetura do Nuvio Guide

O Nuvio Guide mantém os catálogos e metadados exclusivamente vinculados às partidas coletadas do Futebol na TV. A camada Cloudflare Worker só resolve streams para uma partida já publicada.

## Rotas

Com `wrangler.toml` configurado para servir `./addon` como assets:

- `/manifest.json`
- `/catalog/channel/{catalogId}.json`
- `/meta/channel/{metaId}.json`
- `/stream/channel/{metaId}.json` (dinâmica no Worker)

Os catálogos e metadados continuam sendo gerados pelo script `scripts/build-addon-catalogs.js`. O Worker lê o arquivo estático `/meta/channel/{metaId}.json` através do binding `ASSETS`.

## Resolução dinâmica de streams

`config/addon-providers.json` contém provedores independentes. Cada provedor configura `id`, `name`, `enabled`, `baseUrlEnv`, `timeoutMs`, `cacheTtlSeconds` e `channelMap`. A URL-base é injetada no runtime por variável/Secret do Worker; credenciais e URLs privadas não devem ser versionadas.

Para cada partida, o Worker extrai os canais dos links `channel` e `addon-channel` de seu metadado. Os nomes são normalizados sem remover os sinais `+` e `!`. Os IDs correspondentes são consultados em paralelo no endpoint padrão do provedor. O Fenix usa IDs explícitos e o tipo `tv`. Provedores com `resolveChannelIdsFromCatalog` são tratados como addons multi-conteúdo: o Worker lê `/manifest.json`, consulta os catálogos ao vivo configurados no provedor (FrostStream tenta `channel` e `tv`), associa os nomes aos IDs reais publicados no catálogo e preserva o tipo do catálogo para montar a rota de stream:

`{BASE_URL}/stream/{type}/{providerChannelId}.json`

Cada resposta deve seguir o formato Stremio/Nuvio `{ "streams": [...] }`. Respostas inválidas, URLs que não sejam HTTP(S), falhas e timeouts são descartados isoladamente. Os resultados são agregados, deduplicados por URL e armazenados na Cache API pelo menor TTL configurado entre os provedores ativos. Se nenhum provedor estiver habilitado ou nenhuma consulta produzir streams válidos, a resposta será `{ "streams": [] }`.

## Segurança e limites

- Somente URLs-base HTTPS são aceitas.
- URLs de stream devem usar HTTP ou HTTPS e não podem conter credenciais embutidas.
- Timeouts são limitados a 10 segundos.
- TTL é limitado a 300 segundos.
- O Worker não faz scraping, não altera a agenda e não transforma IDs de canal em URLs de mídia.
- A configuração inicial mantém o provedor de exemplo desabilitado.


## Diagnóstico de streams

O Worker registra eventos estruturados com prefixos `[nuvio-guide][router]` e `[nuvio-guide][provider]`. Os eventos indicam resolução de canais, ausência de Secret, quantidade de IDs consultados, status HTTP, JSON inválido, quantidade de streams recebidos/aceitos e motivos de rejeição (URL ausente/inválida, protocolo não suportado, credenciais ou duplicidade). Nenhum valor de Secret, URL-base ou URL de requisição é registrado.

Para IDs Fenix no formato `tv:fenix:...`, a rota continua sendo `/stream/tv/{id}.json`. Para FrostStream, o Worker descobre o tipo a partir dos catálogos suportados encontrados no manifesto (`channel` ou `tv`), usa o `meta.id` sem convertê-lo em slug e monta `/stream/{catalogType}/{id}.json`. A resposta de reprodução esperada continua sendo `{ "streams": [...] }`.
