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

Os eventos permanecem em `data/events.json`. Cada canal associado à partida é representado pelo nome recebido/normalizado na grade. O builder publica esses nomes como links de metadados com categoria `channel`. Quando há correspondência em `config/channel-mappings.json`, o link também recebe a propriedade adicional `ids`, contendo a lista ordenada de IDs fornecidos na configuração.

A retenção histórica em `data/retained-channel-events.json` preserva a identidade da partida e os nomes/atributos dos canais quando uma atualização da fonte deixa de enviar a lista de canais.

## Tabela de tradução de canais

`config/channel-mappings.json` mapeia o nome da grade para os IDs de canal fornecidos pelo usuário:

- chave: nome do canal na grade;
- valor: array ordenado de IDs no formato textual `tv:fenix:...`.

A busca ignora diferenças de caixa e acentuação. Entradas sem ID válido ou marcadas como indisponíveis ficam fora da tabela. O builder apenas copia os IDs para os metadados; não consulta o addon externo, não resolve links e não inicia reprodução. Nenhum manifesto, URL, token ou endpoint externo é armazenado.

## Build e publicação

`scripts/collect-events.js` coleta os eventos; `scripts/build-addon-catalogs.js` gera manifesto, catálogos, metadados e pôsteres. O conteúdo gerado pode ser publicado em hospedagem estática. Não é necessário Worker ou runtime server-side para servir os recursos declarados.
