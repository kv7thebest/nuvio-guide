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

O Nuvio Guide publica os catálogos, metadados e um único endpoint de streams. O build consulta os addons provedores configurados, resolve os canais correspondentes e agrega os streams retornados no endpoint do próprio Guide. Os nomes dos canais/provedores continuam presentes nos campos `name` e `title` de cada stream, e as URLs de reprodução são preservadas.

**Limite confirmado no código do Nuvio:** o aplicativo consulta cada addon instalado separadamente. Ao receber os streams, ele atribui `addonName` e `addonLogo` usando o nome e a logo do manifesto do addon que respondeu — não os campos enviados no JSON do stream. Portanto, quando os streams agregados são servidos pelo Nuvio Guide, o grupo/cabeçalho e a logo exibidos pelo Nuvio são os do próprio **Nuvio Guide**. Não há, no contrato atual do addon, um campo que permita ao Guide se passar por vários addons provedores.

Para que o Nuvio mostre o nome e a logo nativos de cada provedor como grupos separados, o próprio Nuvio precisa consultar o endpoint de streams do addon original (ou implementar suporte explícito a identidade de provedor fornecida por outro addon). O Guide não gera nem exige manifestos adicionais por provedor. Se o addon original também estiver instalado e oferecer suporte ao ID/tipo da partida, o Nuvio poderá consultá-lo como addon independente; isso depende do suporte daquele addon ao ID `nuvio-guide-...`, não pode ser garantido pelo Guide.

**Resumo:** com apenas o Nuvio Guide instalado, os streams agregados podem ser listados e reproduzidos, mas o Nuvio os identifica visualmente como fontes do Nuvio Guide. O nome do provedor pode aparecer no nome/título individual do stream; o cabeçalho e a logo do grupo permanecem os do Guide.


## Atualização e curadoria de disponibilidade

O manifesto publicado pelo repositório está em `addon/manifest.json`; catálogos, metadados e streams são arquivos estáticos versionados em `addon/`. A URL da página do repositório (ou mesmo o arquivo bruto do manifesto) não executa um handler dinâmico por requisição. O Worker em `deploy/guirepo-relay-worker.js` é um relay específico do GuiRepo TV e não serve o Nuvio Guide.

O workflow `Update sports events` atualiza a publicação a cada cinco minutos. Durante `build:addon-catalogs`, `scripts/verify-stream-health.js` revalida os streams presentes nos arquivos publicados: HLS exige playlist e segmento acessíveis; DASH exige MPD estruturalmente válido e BaseURL acessível; mídia direta exige resposta de mídia/assinatura compatível; YouTube usa o endpoint oEmbed para confirmar que o vídeo continua publicamente identificável. Timeout e falhas de rede/HTTP/payload inválido removem a opção da fotografia estática. Uma fonte removida só volta após nova coleta e verificação positiva.

A verificação reduz a janela de exposição de fontes indisponíveis, mas não é instantânea: se uma transmissão cair entre duas execuções, ela pode permanecer visível até a próxima publicação agendada. Não há endpoint dinâmico próprio no contrato/hosting estático atual para filtrar a cada chamada do Nuvio, nem o teste de disponibilidade garante DRM, codec ou reprodução no player de cada dispositivo.

O coletor de catálogos também mescla resultados parciais com a última coleta válida. Catálogo vazio ou falha de provedor não substitui dados bons; os demais provedores ainda podem ser atualizados normalmente.
