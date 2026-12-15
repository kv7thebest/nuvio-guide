# Arquitetura do Nuvio Guide

## Responsabilidade

O Nuvio Guide publica exclusivamente agenda esportiva e metadados de partidas/canais. Não atua como addon de reprodução, não descobre outros addons e não consulta catálogos ou endpoints de streams de terceiros.

## Contrato Stremio

O manifesto declara:

- Recursos: `catalog` e `meta`.
- Tipo de conteúdo: `channel`.
- Catálogos: `live`, `today` e `tomorrow`.

As rotas são arquivos JSON estáticos gerados pelo build:

- `addon/catalog/channel/{catalogId}.json`
- `addon/meta/channel/{metaId}.json`

Não existe recurso `stream` no manifesto.

## Modelo de evento e canal

Os eventos permanecem em `data/events.json`. Cada canal associado à partida é representado pelo nome recebido/normalizado na grade. O builder publica esses nomes como links de metadados com categoria `channel`.

A retenção histórica em `data/retained-channel-events.json` preserva a identidade da partida e os nomes/atributos dos canais quando uma atualização da fonte deixa de enviar a lista de canais.

## Tabela de tradução futura

`config/channel-mappings.json` reserva o mapeamento entre o nome da grade e IDs fornecidos futuramente por um addon de TV:

- chave: nome do canal na grade;
- valor: lista de IDs de canal no addon externo escolhido.

O arquivo começa vazio. Nenhum provedor, manifesto, URL, token ou ID é presumido. Essa configuração não ativa resolução de reprodução e não altera o contrato atual do manifesto.

## Build e publicação

`scripts/collect-events.js` coleta os eventos; `scripts/build-addon-catalogs.js` gera manifesto, catálogos, metadados e pôsteres. O conteúdo gerado pode ser publicado em hospedagem estática. Não é necessário Worker ou runtime server-side para servir os recursos declarados.
