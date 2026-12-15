# Arquitetura do Nuvio Guide

O Nuvio Guide publica agenda, metadados de partidas/canais e respostas estáticas do recurso `stream`. O manifesto declara `catalog`, `meta` e `stream` para o tipo `channel`.

## Rotas estáticas

- `addon/catalog/channel/{catalogId}.json`
- `addon/meta/channel/{metaId}.json`
- `addon/stream/channel/{metaId}.json`

O ID consultado no stream é idêntico ao ID do catálogo/meta (prefixo `nuvio-guide-`). Cada arquivo de stream contém `{ "streams": [...] }`.

## Fontes

`scripts/build-addon-catalogs.js` gera os arquivos para partidas ativas e metadados retidos. `scripts/stream-mappings.js` resolve o nome do canal para IDs usando `config/channel-mappings.json` e procura URLs em `config/stream-sources.json`. Objetos publicados usam `name`, `title` e `url`; URLs precisam ser HTTP(S), inválidas são ignoradas e duplicadas são removidas.

Os IDs `tv:fenix:...` não são URLs reproduzíveis. A hospedagem estática não os converte em streams nem consulta addons externos. A configuração de fontes começa vazia para não publicar links fictícios; sem URLs diretas configuradas, o endpoint retorna `{ "streams": [] }`.

O build gera manifesto, catálogos, metadados, pôsteres e arquivos de stream, sem Worker ou servidor dinâmico.
