# Nuvio Guide

Guia de eventos esportivos e organizador de fontes para o Nuvio.

## Coleta inicial de futebol

A primeira versão do coletor acessa diretamente as páginas públicas do Futebol na TV:

- `/jogos-aovivo`
- `/jogos-hoje`
- `/jogos-amanha`

O GitHub Actions está configurado para executar a coleta a cada cinco minutos e também manualmente (`workflow_dispatch`). Os dados normalizados são publicados em `data/events.json`.

### Desenvolvimento local

Requer Node.js 20 ou superior.

```bash
npm install
npm run collect:events
npm test
```

O coletor preserva o feed anterior e falha se não conseguir extrair nenhum evento, evitando publicar acidentalmente uma agenda vazia. A extração HTML inicial é experimental e precisa ser validada contra as páginas reais; status individuais, placares e estados de adiamento/encerramento ainda não estão confirmados pela fonte.

## Integração com fontes dos addons

A descoberta de fontes dos addons é um requisito central da aplicação e será implementada após a inspeção dos addons provedores que serão fornecidos. O Guide deve exibir somente fontes efetivamente retornadas por esses addons e respeitar a ordem configurada no Nuvio.

### Catálogos dos addons provedores (primeira etapa)

Os cinco catálogos esportivos já auditados estão configurados em `config/providers.json`. O coletor `scripts/collect-provider-catalogs.js` consulta o manifesto de cada addon, valida o tipo/recurso e lê o catálogo em tempo de execução. Os IDs e nomes dos canais são copiados diretamente dos metadados retornados; não existe cadastro manual de IDs de canais.

A paginação é específica por provedor e configurada apenas como estratégia de leitura (Veyra: 100; NTC TV: 200; Tvvio, TVPlay e Bsweb TV: resposta única na captura auditada). As ocorrências duplicadas são preservadas. Execute com:

```bash
npm run collect:providers
```

**Limite atual:** esta primeira versão consulta os cinco provedores conhecidos pela configuração do projeto. Ela ainda não enumera automaticamente todos os addons instalados localmente no Nuvio, nem abre streams no player nativo. Isso depende de uma bridge/API oficial do Nuvio ainda não comprovada.

### Associação de partidas e fontes

Depois de atualizar os catálogos, o comando `npm run build:event-sources` cruza os canais indicados em cada partida com todos os metadados dos provedores e gera `data/event-sources.json`. Cada ocorrência mantém addon, nome e ID originais. Canais sem correspondência ficam sem fonte; não são inventados nem substituídos por canais parecidos.

A saída representa **correspondência de catálogo**, não confirma que o endpoint de stream esteja disponível naquele instante nem que a transmissão reproduza no player Nuvio.


## Resolução das fontes de transmissão

Depois de gerar `data/event-sources.json`, execute:

```bash
npm run resolve:event-streams
```

O comando consulta o recurso `/stream/tv/{id}.json` somente para os IDs que já corresponderam aos canais dos eventos atuais. Consultas repetidas do mesmo par addon/ID são reutilizadas durante a execução, com concorrência limitada.

A saída JSON é enviada ao stdout; o resumo de execução vai para stderr. Assim, URLs temporárias não são gravadas em arquivos estáticos do repositório. O resultado mantém o addon e o ID de origem e classifica cada candidato como `stream-url-available`, `no-playable-url` ou `request-failed`. Apenas URLs HTTP/HTTPS são consideradas utilizáveis.

**Importante:** uma URL retornada pelo addon confirma disponibilidade no endpoint naquele momento, não reprodução confirmada no player nativo do Nuvio. A integração de reprodução continua dependendo de uma bridge/ação oficial documentada.


### Executar a verificação pelo GitHub

Também existe o workflow manual **Check event stream availability**:

1. Abra a aba **Actions** do repositório.
2. Selecione **Check event stream availability**.
3. Clique em **Run workflow** e confirme em **Run workflow**.

Ele atualiza a agenda, coleta os catálogos, associa canais às partidas e consulta os endpoints stream. O resumo mostra quantos candidatos retornaram URL, quantos não tinham URL utilizável e quantas consultas falharam. As URLs temporárias ficam somente no ambiente efêmero do runner e não são publicadas como artefatos.

## Identidade de origem das transmissões no Nuvio

O addon principal `addon/manifest.json` publica somente catálogos e metadados das partidas. Para cada addon de TV habilitado em `config/tv-addon-mappings.json`, o build gera automaticamente um manifesto independente em `addon/providers/<providerId>/manifest.json` e os streams correspondentes em `addon/providers/<providerId>/stream/channel/`.

Cada manifesto usa o nome configurado para o addon de origem e a logo obtida do manifesto remoto desse provedor, quando disponível. O diretório, o manifesto e a identidade são gerados para todos os provedores habilitados; não há uma lista fixa de nomes de addons no gerador.

Mantenha o Nuvio Guide instalado para os catálogos e metadados das partidas e instale também o manifesto de cada provedor de TV que deseja usar. O endereço segue o padrão:

`https://raw.githubusercontent.com/kv7thebest/nuvio-guide/main/addon/providers/<providerId>/manifest.json`

Novos provedores habilitados geram seus próprios manifestos e diretórios durante `npm run build:addon-catalogs`. O workflow de publicação inclui qualquer alteração em `addon/providers/`.
