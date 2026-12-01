# Investigação técnica

## Objetivo desta etapa

Antes de implementar a integração, confirmar como o Nuvio expõe suas APIs para addons e como a fonte de programação entrega os dados. Não presumir endpoints nem formatos.

## Nuvio

Investigar no código-fonte e na documentação:

- Manifesto e estrutura exigidos para um addon.
- APIs disponíveis para enumerar addons instalados e obter a ordem configurada.
- APIs para consultar catálogos/fontes de addons.
- Forma oficial de iniciar a reprodução usando o player nativo.
- Compatibilidade com TVs e limitações de runtime.

**Critério:** só implementar a descoberta de fontes depois de comprovar as APIs e os contratos reais.

## Futebol na TV

Fonte inicial escolhida: https://www.futebolnatv.com.br/

Verificar:

- HTML inicial e conteúdo renderizado.
- Requisições de rede necessárias para carregar a programação.
- Campos reais disponíveis: equipes, competição, horário, canais e status.
- Como a página representa eventos ao vivo, encerrados, adiados e cancelados.
- Fuso horário e consistência dos horários.

Não assumir que existe API pública. Registrar exemplos reais anonimizados e testes de parsing.

## Regras de produto

- Fuso de classificação: `America/Sao_Paulo`.
- Home: `AO VIVO`, `PARTIDAS DE HOJE`, `AMANHÃ`.
- Não declarar um evento ao vivo apenas porque o horário previsto chegou.
- Não exibir um canal como fonte disponível sem localizar uma transmissão correspondente em addon instalado.
- Preservar a ordem dos addons configurada no Nuvio.
- Usar o player nativo; o Guide não hospeda streams.

## Resultado: integração com Nuvio (01/12/2026)

### Fontes oficiais consultadas

- Documentação oficial do protocolo: https://nuvio.tv/docs/addon-protocol
- Código oficial: https://github.com/NuvioMedia/NuvioMobile
- Branch inspecionada: `cmp-rewrite`

### O que foi confirmado no código

1. Addons instalados são mantidos no estado local do aplicativo por `AddonRepository`. O repositório mantém a lista ordenada e permite mover addons.
2. `StreamsRepository` lê a lista de addons habilitados, filtra os que declaram suporte ao recurso `stream` e solicita as fontes aos addons compatíveis.
3. Os grupos de fontes são organizados levando em conta a ordem dos addons instalados. A documentação oficial também declara que as fontes são agrupadas por addon e seguem a ordem do usuário.
4. Plugins são uma integração separada dos addons. O runtime de plugin recebe funções de host específicas; no código inspecionado, `HostFunctions` expõe ID do scraper, configurações, chave TMDB e argumentos da chamada. Não foi encontrada nessa interface uma função pública para listar addons instalados, consultar os streams já retornados por eles ou acionar o player.
5. O protocolo de addon comum é HTTP: o Nuvio solicita recursos declarados no manifesto. O contrato não oferece ao addon remoto uma API para inspecionar o estado local do aplicativo ou chamar diretamente o player.

### Conclusão técnica atual

Um addon remoto padrão, sozinho, não consegue cumprir a exigência central de descobrir automaticamente todos os addons instalados e seus streams. O protocolo não entrega essa visibilidade ao serviço remoto.

Um plugin local também não está comprovado como solução: o runtime observado não expõe a lista de addons nem os resultados de reprodução. Não devemos implementar essa suposição.

### Caminhos a investigar

- Verificar se há uma API/bridge interna adicional para plugins nas plataformas de TV, incluindo WebOS e Tizen.
- Verificar se o Nuvio possui deep link ou ação documentada para abrir um item de stream no player nativo.
- Se não houver API pública, considerar uma integração oficial/feature request ao Nuvio para expor, de forma controlada, os grupos de streams encontrados para um evento e uma ação nativa de reprodução.
- Manter o projeto modular: coleta e apresentação dos eventos podem avançar independentemente; o módulo de descoberta/reprodução de fontes fica bloqueado até existir contrato comprovado.

**Não implementar scraping dos addons, leitura de armazenamento privado, chamadas internas não documentadas ou URLs inventadas.**

## Resultado: primeira inspeção do Futebol na TV (01/12/2026)

Páginas abertas e conteúdo textual visível:

- Página principal: https://www.futebolnatv.com.br/
- Jogos de amanhã: https://www.futebolnatv.com.br/jogos-amanha
- Jogos ao vivo: https://www.futebolnatv.com.br/jogos-aovivo

### Campos visíveis na programação

A página de jogos de amanhã apresenta, no conteúdo renderizado, campeonato, rodada/fase, horário, mandante, visitante e canais/serviços de transmissão. Exemplo observado na página: Brasileirão Série A - Rodada 38, horário 21:30, equipes e canais como RECORD, PREMIERE e CAZÉTV.

A página ao vivo apresenta um estado explícito de vazio ("Nada ao vivo agora") quando não há partidas ao vivo. Isso é útil como indicador de que existe uma visão dedicada a eventos ao vivo, mas ainda não comprova como o site determina o início e o encerramento oficial de cada partida.

### O que ainda não foi comprovado

- Se o conteúdo vem integralmente no HTML inicial ou se parte é carregada por JavaScript.
- Quais endpoints de rede/JSON existem, se houver.
- Como são representados status individuais, placar, partidas adiadas, suspensas e encerradas.
- Como obter todas as datas sem depender somente dos links visíveis.
- Se escudos e imagens possuem URLs estáveis e metadados úteis.

**Decisão:** os campos visíveis confirmam que a fonte contém dados suficientes para começar a desenhar o modelo de evento, mas não iniciar ainda um coletor automático. É necessário inspecionar respostas HTTP/HTML e requisições reais antes de escolher o parser.

## Investigação complementar: possível fonte WOSTI (01/12/2026)

Foi localizada uma página institucional em `https://futebol.tv.br/sobre` que afirma que sua agenda é importada da API Wosti Futebol TV Brasil. A página `https://futebol.tv.br/politica-editorial` também diz que a fonte usada nessa fase é Wosti e que a importação ocorre em intervalos programados.

A WOSTI (World Sports Television Information) informa em seu próprio site que oferece uma API de programação esportiva, inclusive para o Brasil, por meio da plataforma RapidAPI.

**Atenção: não foi comprovado que `futebol.tv.br` seja operado pelo mesmo responsável ou seja tecnicamente relacionado a `futebolnatv.com.br`, que é a fonte inicialmente escolhida pelo projeto.** O site original `futebolnatv.com.br` identifica-se como Futebol na TV / SincNetwork em seus dados públicos. Portanto, não assumir que a declaração da página `futebol.tv.br` descreve a infraestrutura do domínio original.

### Possível caminho de dados

- WOSTI confirma que possui API para programação de jogos e canais.
- Um catálogo de API de terceiros descreve rotas como `/api/Events`, `/api/Competitions` e `/api/Teams`, mas o acesso parece exigir aprovação e não é documentação oficial suficiente para implementação.
- O próprio site WOSTI direciona interessados em API para RapidAPI.

### Decisão

Não integrar a API WOSTI ainda. Primeiro confirmar se o fornecedor tem acesso autorizado, quais são os termos/licença, endpoints atuais, cobertura Brasil, status ao vivo, frequência de atualização e campos de canais/escudos. Em paralelo, continuar a investigação técnica de `futebolnatv.com.br` sem misturar as duas fontes.

## Confirmação institucional da WOSTI e distinção entre domínios (01/12/2026)

A investigação adicional encontrou o aviso legal oficial da WOSTI em https://www.wosti.com/en/legal-notice/. Ele identifica a empresa WOSTI 2020, S.L. como responsável por uma rede de sites que inclui explicitamente https://www.futebolaovivobrasil.com/. O domínio escolhido para a fonte principal do Nuvio Guide, https://www.futebolnatv.com.br/, não aparece na lista de domínios dessa empresa.

Isso confirma que não devemos tratar futebolnatv.com.br e futebolaovivobrasil.com como o mesmo serviço ou presumir que compartilham backend. A API Brasil da WOSTI é uma alternativa oficial independente, não uma API já confirmada do Futebol na TV escolhido pelo projeto.

### API WOSTI Brasil: estado da verificação

- O site institucional da WOSTI confirma que disponibiliza API própria a terceiros via RapidAPI e lista expressamente a agenda do Brasil.
- Existe uma página de produto RapidAPI chamada “WOSTI-Futebol TV Brasil”. A página pública localizada não expôs, no conteúdo acessível nesta inspeção, a documentação completa dos endpoints nem exemplos de resposta.
- Um catálogo de terceiros descreve rotas como /api/Events, /api/Competitions e /api/Teams, mas isso não substitui a documentação oficial nem prova que esses endpoints e campos estejam atualmente disponíveis.
- Ainda não foi confirmado se a API fornece status ao vivo confiável, placar, fases/rodadas, escudos, histórico de atualizações, cobertura de todos os eventos desejados ou condições comerciais adequadas.

### Decisão atualizada

Manter futebolnatv.com.br como fonte principal, conforme a escolha do projeto. Tratar WOSTI Brasil como alternativa separada para avaliação técnica e eventual contato comercial. Não trocar a fonte nem implementar a API até validar documentação oficial, acesso, licença, cobertura, status e formato real das respostas.

## Segunda inspeção do Futebol na TV: conteúdo e limite da inspeção (01/12/2026)

Foi reaberta a página https://www.futebolnatv.com.br/jogos-amanha e consultado o conteúdo completo disponibilizado pelo leitor web. A página informa 26 jogos para amanhã e expõe os dados dos confrontos como texto, não apenas como imagens: campeonato, rodada/fase, horário, equipes e canais. Os escudos e imagens são referenciados por links do domínio `static.futebolnatv.com.br`.

A página de jogos ao vivo foi consultada novamente e, nessa captura, informou "0 jogos" e "Nada ao vivo agora". Isso comprova a existência de uma visão separada de jogos ao vivo, mas não revela os estados individuais dos eventos quando existem partidas em andamento.

### O que essa inspeção permite concluir

- A camada de conteúdo renderizado é legível e contém os principais campos para a agenda.
- A página agrupa visualmente os eventos por competição; o Nuvio Guide continuará ordenando os cards por horário dentro das três seções definidas pelo produto, sem copiar a ordem dos campeonatos.
- Os links de imagens apontam para o domínio estático da própria plataforma. Ainda falta abrir os links e verificar se cada imagem de equipe é um escudo identificável, estável e utilizável.
- A leitura da página por um navegador de pesquisa não equivale a capturar o HTML bruto nem o tráfego de rede do navegador.

### Limite técnico encontrado

O ambiente de inspeção disponível nesta etapa não permitiu fazer uma requisição HTTP direta ao domínio nem abrir as ferramentas de rede do navegador. Portanto, não foi possível verificar os scripts carregados, chamadas XHR/fetch, endpoints JSON, cabeçalhos, cookies ou o HTML bruto. Nenhum endpoint de API do Futebol na TV foi identificado ou deve ser presumido.

### Próxima verificação necessária

Obter uma captura de rede real da página (HAR) ou inspecionar o HTML bruto e os scripts carregados em um navegador com DevTools. A captura deve abranger a abertura de `/jogos-amanha` e `/jogos-aovivo`; depois, identificar quais requisições contêm os dados e testar se podem ser consultadas sem sessão. Até lá, não implementar scraper nem declarar que existe uma API pública.


## Terceira inspeção do Futebol na TV: primeira captura HAR (01/12/2026)

Foi analisado o arquivo HAR enviado pelo usuário. A captura contém 100 entradas de rede e registra navegação para a página inicial `https://www.futebolnatv.com.br/` (os eventos de pageview também apontam para a raiz do domínio), não para `/jogos-amanha` nem `/jogos-aovivo`.

### Requisições próprias identificadas

- `GET https://www.futebolnatv.com.br/api/state`: resposta JSON. Em uma resposta capturada, o corpo visível foi `{"live":0,"versions":{"amanha":"1ji1xs1v4oixa","aovivo":"2hidlxw2r0yq5","hoje":"27538q1f758q3","ontem":"1mihpj9n16vl6"}}`.
- `GET https://www.futebolnatv.com.br/api/spots`: resposta JSON com uma lista `slots` de espaços publicitários; não é a agenda de partidas.
- `POST https://hits.sincnetwork.com.br/api/event`: telemetria de pageview/engajamento, não dados de partidas.

A captura também contém requisições de anúncios, analytics e player de vídeo de terceiros, que não são relevantes para a programação esportiva.

### Conclusão confirmada e limite

O endpoint `/api/state` é uma pista útil: ele informa o contador de eventos ao vivo (`live`) e identificadores de versão para as quatro visões de data (`amanha`, `aovivo`, `hoje`, `ontem`). Isso sugere um mecanismo de versão/estado que pode ajudar a detectar mudanças na programação.

**Ainda não foi capturada a requisição que entrega os dados completos dos jogos.** O HAR da página inicial não permite afirmar qual endpoint contém os eventos, nem revela os campos de cada partida, os status individuais ou o formato de resposta da agenda. Não implementar um coletor usando apenas `/api/state` ou `/api/spots`.

### Próxima captura necessária

Repetir a exportação HAR separadamente depois de abrir `https://www.futebolnatv.com.br/jogos-amanha` e, em seguida, `https://www.futebolnatv.com.br/jogos-aovivo`. Em cada página, deixar o filtro Fetch/XHR selecionado, limpar a lista, recarregar a página e exportar as requisições com conteúdo. Antes de compartilhar, usar a opção de sanitização de dados sensíveis, pois HARs podem conter cookies e tokens.


## Quarta inspeção do Futebol na TV: HAR das páginas de amanhã e ao vivo (01/12/2026)

Foram analisados os dois arquivos HAR enviados pelo usuário:

- `www.futebolnatv.com.br.jogos.amanha.har`
- `www.futebolnatv.com.br.jogos.ao..vivo.har`

### Resultado comparativo

As duas capturas incluem chamadas para os mesmos endpoints próprios:

- `GET /api/state`
- `GET /api/spots`

A captura de amanhã registra o `Referer` `https://www.futebolnatv.com.br/jogos-amanha`; a captura ao vivo registra `https://www.futebolnatv.com.br/jogos-aovivo`. Portanto, as duas páginas foram efetivamente abertas durante as capturas.

### Resposta de estado e cache

Em ambas as capturas, `/api/state` respondeu HTTP `304 Not Modified`. O navegador enviou o cabeçalho condicional `If-None-Match: "1ysmnrucglvyu"`, e o servidor devolveu o mesmo ETag. Na captura anterior da página inicial, o corpo JSON desse endpoint foi registrado:

```json
{
  "live": 0,
  "versions": {
    "amanha": "1ji1xs1v4oixa",
    "aovivo": "2hidlxw2r0yq5",
    "hoje": "27538q1f758q3",
    "ontem": "1mihpj9n16vl6"
  }
}
```

O endpoint `/api/spots` respondeu HTTP 200 com JSON de espaços publicitários, não com a programação esportiva.

### O que não apareceu

Nenhuma das duas capturas contém uma requisição de rede identificável que entregue a lista de partidas. As entradas observadas também incluem chamadas de analytics/telemetria e recursos do JW Player, que não devem ser confundidos com a agenda de jogos.

### Conclusão

As capturas confirmam o uso de `/api/state` como mecanismo de estado/versões e `/api/spots` como dados de publicidade, mas **não identificam ainda a fonte da lista de eventos**. O status HTTP 304 explica por que o corpo de `/api/state` não foi reenviado; ele não significa que a programação esteja nesse endpoint.

### Próximo teste no Chrome

Fazer uma nova captura com estas condições:

1. Abrir DevTools > Network e selecionar **All**, não apenas Fetch/XHR.
2. Marcar **Disable cache** enquanto DevTools estiver aberto.
3. Limpar a lista de requisições.
4. Abrir/recarregar diretamente `/jogos-amanha`.
5. Aguardar a página renderizar completamente e exportar HAR com conteúdo.
6. Repetir em `/jogos-aovivo`.

A captura com **All** é necessária para incluir a resposta do documento HTML e recursos/scripts que podem conter ou iniciar a obtenção dos dados. A opção **Disable cache** deve evitar que a resposta condicional 304 esconda o corpo de estado. Sanitizar cookies e cabeçalhos de autenticação antes de compartilhar o arquivo.


## Ajuste de abordagem após a primeira captura HAR (01/12/2026)

A captura HAR é uma ferramenta complementar de diagnóstico, não um pré-requisito para começar a integração da agenda. A implementação inicial deve testar primeiro a abordagem simples e direta:

1. O coletor executado pelo GitHub Actions acessa as páginas públicas de programação do Futebol na TV (por exemplo, hoje, amanhã e ao vivo).
2. Extrai os dados disponíveis no HTML retornado, incluindo partidas, horários, equipes, competição/fase e canais.
3. Normaliza os registros para o esquema JSON do Nuvio Guide e publica o feed.
4. Executa em intervalo de cinco minutos, conforme a meta do projeto.

Pode-se usar parsing de HTML/JSON-LD e seletores DOM conforme o conteúdo real da página. Só investigar endpoints internos se o HTML público não trouxer algum campo necessário ou se o teste demonstrar que parte essencial dos dados é carregada separadamente. Não bloquear a primeira versão por essa investigação.

### Descoberta de fontes dos addons

A descoberta de canais é requisito central do Nuvio Guide. A conclusão anterior sobre os limites do addon remoto padrão foi baseada no protocolo e no código oficial consultados, mas não substitui a análise dos addons concretos que o usuário pretende fornecer.

Próxima ação: receber os pacotes/repositórios dos addons provedores de canais, inspecionar seus manifestos, contratos de recursos e respostas, e então definir a integração mais simples e compatível com o Nuvio. Não declarar a funcionalidade impossível nem assumir acesso a estado local do aplicativo antes dessa análise concreta. Preservar a ordem dos addons e usar somente fontes realmente retornadas pelos provedores.


## Primeira implementação do coletor HTML (01/12/2026)

Foi adicionada uma primeira implementação experimental, sem depender de API privada:

- `scripts/collect-events.js`: acessa diretamente as páginas públicas de ao vivo, hoje e amanhã; tenta extrair confrontos, escudos, horário, competição/fase e canais do HTML.
- `.github/workflows/update-events.yml`: agenda execução a cada cinco minutos e permite execução manual pelo GitHub Actions.
- `data/events.json`: feed inicial no formato definido pelo projeto.
- `scripts/validate-events.js`: valida os campos básicos do feed.
- `package.json`: adiciona o comando `npm run collect:events` e a dependência Cheerio para parsing HTML.
- `README.md`: documenta execução e limites da primeira versão.

### Limites conhecidos desta primeira versão

A extração ainda é experimental: os seletores e heurísticas precisam ser verificados contra o HTML bruto real e os primeiros logs do GitHub Actions. Os estados individuais (encerrado, adiado, suspenso), placares e status ao vivo por partida ainda não foram implementados, pois a página pública ao vivo só permite afirmar que há uma lista dedicada de partidas em andamento. O script falha e preserva o feed anterior se não extrair eventos, para evitar publicar um JSON vazio por erro de parsing.

### Estado observado na página pública nesta inspeção

A página de amanhã mostrou 26 partidas na captura consultada; a página ao vivo mostrou 0 jogos e a mensagem "Nada ao vivo agora". Esses valores são apenas uma observação pontual da página, não dados fixos nem garantia de atualização futura.

### Próxima validação

Aguardar a primeira execução do workflow e conferir os logs. Se a extração não identificar os cards corretamente, ajustar os seletores usando o HTML real, sem exigir nova captura HAR como pré-condição. Depois disso, testar cobertura de hoje/amanhã e confirmar o formato do feed antes de avançar para escudos/status.


## Correção após primeiro teste do GitHub Actions (01/12/2026)

A primeira execução do coletor conseguiu acessar as três páginas e recebeu HTML (62 KB em ao vivo, 67 KB em hoje e 119 KB em amanhã), mas extraiu zero eventos. A causa identificada no código foi um erro de escape nas expressões regulares: os padrões de espaço em branco e horário estavam procurando barras invertidas literais em vez de espaços/dígitos/limites de palavra.

Correção aplicada em `scripts/collect-events.js`, commit `b59651b`: normalização dos escapes nas expressões regulares. Isso corrige a causa concreta do zero extraído, mas a coleta ainda precisa ser executada novamente para confirmar se a estrutura HTML usa imagens `img[alt]` para os escudos como a heurística espera. Se ainda falhar, o próximo ajuste será baseado em amostras reais do HTML recebido, não em tentativa aleatória.


## Primeiro teste bem-sucedido do coletor (01/12/2026)

A execução manual do workflow concluiu com sucesso e fez push do feed para `main` (commit observado no log: `4515979`). O coletor recebeu HTML das três páginas e extraiu 28 eventos:

- `/jogos-aovivo`: 0 eventos (consistente com a página sem jogos ao vivo nessa captura).
- `/jogos-hoje`: 2 eventos.
- `/jogos-amanha`: 26 eventos.

O arquivo `data/events.json` foi gerado e publicado. Isso confirma a viabilidade da abordagem direta de acessar as páginas e extrair HTML, sem precisar identificar uma API privada.

### Problemas de qualidade encontrados ao inspecionar o feed

O primeiro feed é prova de conceito, não está pronto para consumo final:

- Os campos `channels` aparecem vazios nos eventos inspecionados, apesar de o site mostrar canais na página. A heurística atual procura nomes de canais no texto do contêiner selecionado, mas esses nomes podem estar fora do nó ou em elementos com estrutura diferente.
- Alguns nomes de competição e rodada estão contaminados por texto vizinho (por exemplo, horário/equipes/canais concatenados). A função atual procura a competição no texto de ancestrais e captura mais texto do que deveria.
- A página ao vivo vazia não deve ser confundida com erro: nessa execução o HTML foi carregado e a contagem zero é compatível com a ausência de eventos ao vivo.

### Próxima correção

Refinar o parser para localizar o contêiner mais preciso de cada partida, extrair canais a partir dos elementos específicos de transmissão e competição/fase a partir do cabeçalho de grupo, evitando texto agregado de ancestrais. Adicionar validações que sinalizem evento sem canais quando a página apresentar canais, e evitar aceitar competição com horário/equipes embutidos. Manter a coleta funcionando e preservar o feed válido anterior em caso de falha.


## Refinamento do parser após inspeção do conteúdo renderizado (01/12/2026)

A leitura da página `/jogos-amanha` confirmou a sequência dos dados por partida: competição/fase, horário, duas equipes e canais. Exemplos visíveis incluem Athletico PR x São Paulo com RECORD, PREMIERE e CAZÉTV; Liverpool x Sunderland com ESPN 4 e DISNEY+; e Real Sociedad x Real Madrid com CAZÉTV. O texto também confirma que a competição/rodada aparece antes do horário e que os canais vêm depois dos dois times.

Com base nisso, foi atualizado `scripts/collect-events.js` (commits `4190794`, `4a8062c` e `e3f60bc`) para:

- Escolher o menor contêiner DOM que ainda contém horário e dois escudos com texto alternativo.
- Procurar o texto dos canais no contêiner e em ancestrais próximos, pois os nomes dos canais podem estar em elementos irmãos dos escudos/horário.
- Evitar duplicar o mesmo confronto na mesma data.
- Registrar no diagnóstico quantos eventos têm canais e quantos ficaram sem competição reconhecida.
- Limpar texto de equipes, horários, fase e canais antes de formar o nome da competição.

**Ainda é uma tentativa de refinamento, não uma validação concluída.** O próximo workflow precisa confirmar os números `withChannels` e revisar amostras reais de `events.json`. Se o DOM real separar os elementos de outra forma, ajustar a partir do resultado. Não afirmar que todos os canais e competições estão corrigidos até essa verificação.


## Primeiro addon provedor inspecionado: Veyra (01/12/2026)

O usuário forneceu o manifesto completo do Veyra Addon BR, versão 2.1.5.

### Capacidades confirmadas no manifesto

- O addon declara os tipos `movie`, `series` e `tv`.
- Declara recursos `catalog`, `meta` e `stream`.
- O catálogo de canais é `veyra_canais`, do tipo `tv`.
- O catálogo expõe filtros `genre`, `search` e `skip`.
- As opções de gênero incluem categorias de canais esportivos, Premiere, ESPN, canais abertos, Globo, Disney+, filmes/séries, infantis e outras.
- O recurso `stream` aceita itens `tv` com prefixos `tt`, `tmdb:` e `veyra:`.

### Decisão de correspondência de canais

O nome visível do canal será a chave de correspondência com os nomes extraídos do Futebol na TV. O Nuvio Guide deve preservar ocorrências duplicadas e suas origens; por exemplo, duas entradas ESPN do mesmo addon podem representar fontes diferentes e não devem ser deduplicadas.

A normalização deverá ser conservadora: diferenças de caixa, espaços e acentos podem ser normalizadas; equivalências conhecidas como `DISNEY+` e `Disney Plus` ou `PREMIERE` e `Premiere Clubes` serão mantidas numa tabela explícita. Canais numerados distintos (por exemplo, ESPN e ESPN 2) não devem ser fundidos automaticamente.

### Identificadores internos

O usuário não precisa conhecer nem cadastrar IDs internos. Quando o catálogo do provedor retornar os itens, o Guide poderá associar cada nome visível ao ID retornado pelo próprio catálogo e usar esse ID ao consultar o recurso `stream`. Isso precisa ser validado com uma resposta real do endpoint de catálogo e de stream do Veyra.

### Limite de integração ainda aberto

O manifesto não revela sozinho como enumerar todos os addons instalados no perfil Nuvio. O protocolo remoto documentado não dá ao addon acesso automático à lista local de addons. A arquitetura ainda precisa definir como os provedores serão configurados/identificados pelo Guide e como os resultados de stream serão encaminhados ao player nativo, sem depender de APIs privadas ou não documentadas.


## Inventário dos cinco addons provedores (01/12/2026)

O usuário forneceu os manifestos completos dos cinco addons que pretende considerar como provedores de canais. Esta seção registra apenas o que os manifestos declaram; eles não comprovam, por si só, o conteúdo real dos catálogos nem a capacidade de iniciar reprodução.

| Addon | ID | Catálogos relevantes | Prefixos declarados | Pesquisa/filtros |
|---|---|---|---|---|
| Veyra 2.1.5 | `community.veyra.addon` | `veyra_canais` | `tt`, `tmdb:`, `veyra:` para stream | `genre`, `search`, `skip` |
| NTC TV 2.2.2 | `br.ntctv.live` | `ntctv-live` | `ntctv`, `ntc` | `genre`, `search`, `skip`; catálogo declara pageSize 100 |
| Bsweb TV 4.7.0-5756 | `m3u.bswebtv.addon` | `canaisabertos`, `esportes`, `streaming`, `filmeseseries`, `noticias`, `entretenimento`, `documentarios`, `infantil` | `m3u` | Nenhum extra declarado |
| Tvvio 2.1.0 | `community.tvvio` | catálogo geral `tvvio` e catálogos separados por categoria, incluindo `tvvio.esportes` | `ec` | `genre` no catálogo geral e `search` nos catálogos |
| TVPlay 2.3.1 | `community.tvplay` | catálogo geral `tvplay`, `tvplay.jogos` e catálogos por categoria, incluindo `tvplay.esportes` | `ec`, `jogo:` | `genre`, `search`; catálogo de jogos também declara `skip` |

### Observações específicas

- **Bsweb TV:** separa canais por catálogos, incluindo Esportes. O manifesto não declara filtros, pesquisa ou paginação.
- **Tvvio:** possui catálogo esportivo separado e pesquisa. O manifesto descreve EPG e duas modalidades de entrega de stream (relay HLS e stream direto com `proxyHeaders`); isso é uma descrição do addon, ainda não um teste de compatibilidade do Guide.
- **TVPlay:** além do catálogo de canais esportivos, declara `tvplay.jogos`, com categorias Futebol, Basquete e Hóquei. O prefixo `jogo:` indica que o addon também identifica itens de jogos, mas precisamos inspecionar exemplos reais para saber como eles se relacionam com eventos e streams de canais.
- **Tvvio e TVPlay:** ambos oferecem uma opção `probe` para testar a disponibilidade do stream antes de listar; por padrão o manifesto indica `true`. Esse teste pode afetar latência e deve ser avaliado antes de escolher como consultar os catálogos.

### Arquitetura de descoberta a validar

1. Consultar os catálogos relevantes de cada provedor.
2. Ler os nomes exibidos e os IDs efetivamente retornados por cada catálogo.
3. Comparar os nomes com os canais informados pelo Futebol na TV usando normalização conservadora e aliases explícitos.
4. Preservar todas as ocorrências, inclusive nomes repetidos no mesmo addon, mantendo addon de origem, posição e ID retornado.
5. Para cada correspondência, consultar o recurso `stream` usando o ID retornado pelo catálogo, nunca IDs inventados ou cadastrados manualmente.
6. Validar o formato das respostas `stream` e o caminho suportado para entregar a fonte ao player nativo do Nuvio.

### O que os manifestos ainda não comprovam

- Que os endpoints de catálogo retornam exatamente os nomes esperados ou que todos os canais estejam presentes.
- Se há paginação efetiva e como cada provedor a implementa (a declaração pageSize do NTC precisa ser testada).
- Se itens repetidos são realmente retornados separadamente e com IDs distintos.
- Se o recurso `stream` de cada item devolve uma URL reproduzível e quais headers, proxies ou metadados são necessários.
- Se o Nuvio Guide, como addon remoto padrão, pode consultar os cinco serviços externos e iniciar a reprodução no player nativo sem uma bridge oficial.

### Próxima etapa de investigação

Obter respostas reais de catálogo e stream dos cinco provedores, começando pelos catálogos esportivos e pelo catálogo geral quando necessário. Registrar exemplos de itens, IDs, duplicatas, paginação e estrutura das respostas. Em paralelo, continuar verificando a interface oficialmente suportada pelo Nuvio para abrir streams no player nativo. Até essas verificações, não declarar a integração completa nem gerar um pacote instalável como se a reprodução estivesse pronta.


## Primeiro teste real de catálogo e stream: Veyra (01/12/2026)

Com o computador Windows do usuário conectado ao Desktop Commander Remote, foi possível consultar o serviço do Veyra diretamente por HTTP, usando cabeçalhos de cliente compatíveis com Stremio. A resposta não exige que o usuário percorra manualmente a lista no aplicativo.

### Catálogo

Requisição testada:

`GET /catalog/tv/veyra_canais.json`

Resultado observado:

- HTTP 200.
- Resposta JSON no formato Stremio, com a coleção `metas`.
- A primeira resposta trouxe 100 itens.
- Cada item observado contém `id`, `type`, `name`, `posterShape`, `poster`, `logo`, `genres` e `description`.
- Exemplos reais de nomes/IDs: `DAZN 01` → `veyra:4:c:667`; `DAZN 02` → `veyra:4:c:668`; `NSPORTS FHD` → `veyra:4:c:643`; `NSPORTS HD` → `veyra:4:c:644`; `NSPORTS SD` → `veyra:4:c:645`.
- A amostra retornada também contém duas entradas com o nome normalizado `3 PALAVRINHAS`, mas com IDs distintos (`veyra:5:c:4415477` e `veyra:5:c:4415573`). Isso confirma que o catálogo pode fornecer duplicatas legítimas como itens separados; o Guide deve preservá-las.
- Os gêneros observados na primeira página incluíram `Canais | Danz`, `Canais | NSports` e `Canais | 24 Horas`. A amostra inicial não trouxe uma categoria esportiva abrangente; os nove itens classificados na inspeção por nome/gênero foram seis DAZN e três NSports.

### Paginação: ainda não validada

Foi tentada a rota `/catalog/tv/veyra_canais/skip=100.json`, também com HTTP 200, mas a resposta repetiu o primeiro conjunto (incluindo primeiro e último nomes iguais aos da primeira página). Portanto, **não considerar a paginação validada**. Investigar a sintaxe exata aceita pelo serviço e se o catálogo está limitado a 100 resultados. O total de canais do catálogo ainda é desconhecido.

### Recurso stream

Foi testada a consulta do item `veyra:4:c:667`:

`GET /stream/tv/veyra%3A4%3Ac%3A667.json`

Resultado observado:

- HTTP 200.
- A resposta contém `streams` com uma entrada.
- A entrada inclui `name` ("Veyra Ao vivo") e uma URL HLS (`url`).
- A URL é temporária/assinada, com parâmetros de expiração; não deve ser armazenada no feed nem tratada como permanente.
- Ainda não foi testada a reprodução efetiva dessa URL no player nativo Nuvio, nem a validade dos cabeçalhos/proxy em dispositivos diferentes.

### Conclusões confirmadas

1. A consulta automatizada do catálogo é viável sem navegar visualmente por centenas de itens.
2. O catálogo devolve nomes e IDs reais, portanto a associação nome → ID pode ser construída dinamicamente sem cadastro manual de IDs.
3. Duplicatas com IDs distintos aparecem na resposta real e devem ser mantidas.
4. O recurso `stream` aceita o ID retornado pelo catálogo e devolve uma fonte HLS.

### Próximos testes

- Determinar a paginação correta e o total de itens do catálogo Veyra.
- Consultar o catálogo com filtros de gênero para localizar as categorias esportivas declaradas no manifesto.
- Testar mais de uma ocorrência duplicada e comparar seus streams.
- Verificar a política de expiração/renovação das URLs.
- Testar como uma fonte obtida pelo Guide pode ser entregue ao player nativo por uma interface oficialmente suportada pelo Nuvio.

**Limite:** este teste comprova o contrato HTTP de catálogo e stream do Veyra, não a integração automática com todos os addons instalados nem a reprodução dentro do player Nuvio.


### Correção e aprofundamento: paginação e filtros do Veyra (01/12/2026)

Os testes adicionais esclareceram a paginação. A rota com `skip` no caminho funciona e **não repete a primeira página**:

- `/catalog/tv/veyra_canais.json`: primeira página, 100 itens; começou em `DAZN 01`.
- `/catalog/tv/veyra_canais/skip=100.json`: segunda página, 100 itens; começou em `As Tartarugas Ninjas`.
- `/catalog/tv/veyra_canais/skip=200.json`: terceira página, 100 itens; começou em `Kick Buttowski`.
- `/catalog/tv/veyra_canais/skip=1000.json`: outra página distinta, 100 itens; começou em `TV Gazeta Sul HD`.

A variante de query string `?skip=100` repetiu a primeira página e não deve ser usada. O teste anterior que sugeriu repetição foi inconclusivo; a rota de paginação correta é o parâmetro no caminho, conforme os exemplos acima.

### Filtros esportivos reais

O manifesto apresenta rótulos com espaçamento diferente dos valores de gênero efetivamente retornados nos metadados. Para o filtro funcionar, é necessário preservar o valor exato do catálogo, inclusive espaços:

- `Canais |  Danz` (dois espaços antes de Danz): retorna 6 canais — DAZN 01 a DAZN 06.
- `Canais |  NSports` (dois espaços antes de NSports): retorna 3 canais — NSPORTS FHD, NSPORTS HD e NSPORTS SD.

Os dois filtros foram testados com HTTP 200 e os itens retornados mantêm seus IDs originais. O filtro Danz sem o segundo espaço retornou zero itens. O catálogo geral também contém outras categorias, por exemplo `Canais | Globos` e `Canais | 24 Horas²`; o último foi testado e devolveu uma página de 100 itens, demonstrando que também exige paginação.

### Estado atual da cobertura

Foram consultadas páginas com offsets 0, 100, 200, 300, 400, 500, 600, 700, 800, 900 e 1000, todas com 100 itens. Isso comprova que o catálogo tem pelo menos 1.100 posições acessíveis, mas **não determina o total**. O total e a condição de parada ainda precisam ser descobertos; não assumir que a primeira página representa o catálogo completo.

### Implicações para a implementação

- Percorrer páginas incrementando `skip` em 100 e parar apenas quando a resposta vier sem itens ou houver outro sinal explícito de fim.
- Consultar categorias esportivas usando os gêneros exatos retornados pelos metadados, não os rótulos aproximados do manifesto.
- Para o Veyra, a coleta inicial esportiva pode consultar diretamente os filtros Danz e NSports, mas deve preservar os IDs, nomes e quaisquer duplicatas que apareçam.
- O resultado de stream continua sendo uma URL HLS temporária; a renovação deverá ocorrer consultando novamente o recurso `stream`, não reutilizando URLs antigas.


## Auditoria completa do catálogo Veyra e fontes esportivas (01/12/2026)

Após a primeira interpretação incorreta dos filtros DAZN/NSports, foi feita uma varredura paginada do catálogo geral, não apenas dos gêneros esportivos isolados.

### Varredura integral

- Catálogo consultado: `/catalog/tv/veyra_canais.json`.
- Paginação: rota `/catalog/tv/veyra_canais/skip=N.json`, incrementando N de 100 em 100.
- Foram percorridas 63 páginas: offsets 0 até 6200.
- As primeiras 62 páginas retornaram 100 itens cada; a última (offset 6200) retornou 52.
- Total observado: **6.252 itens de catálogo**. A resposta final com 52 itens confirma o fim da paginação nesta varredura.
- Uma busca textual ampliada por famílias de nomes esportivos retornou 652 ocorrências candidatas. Esse número é uma triagem, não o total definitivo de canais esportivos: alguns nomes podem ser eventos/itens especiais ou falsos positivos e precisam de classificação antes de virar contagem oficial.

### Evidência de múltiplas fontes e duplicatas

O catálogo geral mistura itens com diferentes namespaces de ID, por exemplo `veyra:1:`, `veyra:4:`, `veyra:5:`, `veyra:6:`, `veyra:8:` e `veyra:11:`. O mesmo nome e qualidade pode aparecer várias vezes com IDs diferentes. Essas ocorrências devem ser mantidas separadas, sem deduplicar pelo nome.

Exemplos observados:

- `ESPN FHD`: IDs `veyra:5:c:49`, `veyra:4:c:570`, `veyra:6:c:424142`, `veyra:8:c:487`.
- `ESPN 2 FHD`: `veyra:5:c:43`, `veyra:4:c:573`, `veyra:6:c:424146`, `veyra:8:c:477`.
- `Premiere Clubes FHD`: `veyra:5:c:122`, `veyra:4:c:594`, `veyra:6:c:424208`, `veyra:8:c:498`.
- `Premiere Clubes HD`: `veyra:5:c:123`, `veyra:4:c:595`, `veyra:6:c:424209`, `veyra:8:c:499`.
- `SporTV FHD`: `veyra:5:c:148`, `veyra:4:c:558`, `veyra:6:c:423791`.
- `SporTV 2 FHD`: `veyra:5:c:144`, `veyra:4:c:561`, `veyra:6:c:423795`, `veyra:8:c:505`.
- `Band Sports FHD`: `veyra:5:c:10`, `veyra:4:c:555`, `veyra:6:c:424166`, `veyra:8:c:469`.
- Também aparecem várias ocorrências de DAZN, Combate, GOAT, CazéTV, SportyNet, XSports, NBA League Pass, UFC/Fight Pass e canais de outras modalidades.

Os nomes e IDs acima são amostras reais do catálogo; não representam uma lista exaustiva das fontes.

### Teste do recurso stream em múltiplas ocorrências

Foram consultados 19 IDs reais de quatro famílias de canais (ESPN FHD, Premiere Clubes FHD, SporTV FHD, Premiere 2 FHD e Band Sports FHD), distribuídos entre namespaces diferentes. **Todos os 19 requests ao recurso `/stream/tv/{id}.json` retornaram HTTP 200 e uma entrada em `streams`**, com o nome da fonte `Veyra Ao vivo`.

Isso comprova que não se trata apenas de metadados repetidos: os IDs de diferentes ocorrências também são aceitos pelo recurso de stream e retornam uma fonte. Ainda não comprova que todos os streams estejam reproduzindo corretamente no player Nuvio; esse teste de reprodução continua separado.

### Correção da conclusão anterior

A afirmação anterior de que a inspeção havia encontrado somente nove canais esportivos estava errada. Os nove itens eram apenas o resultado de dois filtros específicos (DAZN e NSports), não o inventário esportivo do catálogo. A varredura geral demonstra milhares de itens e muitas ocorrências de fontes esportivas repetidas.

### Próxima etapa da auditoria

1. Classificar os candidatos por família esportiva e remover falsos positivos sem eliminar duplicatas.
2. Consultar os streams de uma amostra maior, incluindo IDs com prefixo `veyra:1:` e outras famílias, e registrar erros/headers quando houver.
3. Separar disponibilidade de catálogo (metadado presente) de disponibilidade de stream (recurso retorna fonte) e de reprodução real no player.
4. Só depois repetir a mesma metodologia nos catálogos dos outros provedores, começando pelo NTC TV.


## Segundo provedor testado: NTC TV (01/12/2026)

Foi consultado diretamente o manifesto e o catálogo público do NTC TV pelo computador Windows conectado, usando cabeçalhos de cliente compatíveis com Stremio.

### Manifesto confirmado

- URL: `https://ntcstudios.com.br/ntctv/manifest.json`.
- HTTP 200; ID `br.ntctv.live`, nome `NTC TV`, versão `2.2.2`.
- Recursos: `catalog`, `meta`, `stream`.
- Tipos declarados: `tv`, `channel`.
- Catálogo: `ntctv-live`, tipo `tv`, nome `NTC TV (Todos os Canais)`.
- O manifesto declara `pageSize: 100` e suporta `genre`, `search` e `skip`.
- A lista de gêneros inclui categorias específicas como Premiere, Esportes, SporTV, ESPN, GE TV, X Sports, GOAT, Cazé TV, SportyNet, NSports e Lutas.

### Catálogo completo e paginação observada

Requisição inicial: `GET /catalog/tv/ntctv-live.json`.

- HTTP 200; resposta contém `metas`.
- A resposta inicial trouxe 200 itens, apesar do `pageSize: 100` declarado no manifesto.
- O caminho `/catalog/tv/ntctv-live/skip=N.json` funciona. A query string `?skip=100` também foi observada retornando a mesma página que o caminho `skip=100`.
- Importante: `skip=100` retorna 200 itens e compartilha 100 IDs com a página inicial. Portanto, avançar de 100 em 100 duplica metade de cada resposta.
- Comparação de IDs confirmou que `skip=200` não se sobrepõe à página inicial. A coleta completa foi feita avançando de 200 em 200.
- Páginas em offsets 0, 200, 400, 600, 800, 1000, 1200, 1400 e 1600 retornaram 200 itens; offset 1800 retornou 86; offset 2000 retornou zero.
- Total coletado: **1.886 itens, 1.886 IDs únicos**. O catálogo terminou nessa varredura.
- A regra de paginação observada para este endpoint deve usar incremento 200, mesmo que o manifesto declare pageSize 100. Revalidar periodicamente caso o backend mude.

### Filtros esportivos reais

Os filtros foram construídos com os valores exatos de gênero obtidos no manifesto e codificados para URL. Resultados observados:

| Gênero (rótulo do manifesto) | Itens |
|---|---:|
| Premiere | 24 |
| Esportes | 9 |
| SporTV | 11 |
| ESPN | 18 |
| X Sports | 3 |
| GOAT | 5 |
| Cazé TV | 5 |
| SportyNet | 5 |
| NSports | 2 |
| Lutas | 3 |

Essas contagens são por resposta de filtro e não devem ser somadas automaticamente como total geral, pois categorias podem se sobrepor. O filtro Esportes inclui Band Sports e Fish TV; os filtros dedicados retornam canais por família. O filtro NSports retorna duas entradas distintas com o mesmo nome visível `Nsports FHD`, mas IDs diferentes: `ntctv-nsports-fhd` e `ntctv-nsports-fhd-1`. Preservar as duas.

Exemplos do catálogo geral e dos filtros: `F1 Live` (`ntctv-f1`), `ESPN FHD` (`ntctv-espn-fhd`), `PREMIERE CLUBES FHD` (`ntctv-premiere-clubes-fhd`), `Sportv 1 FHD` (`ntctv-sportv-1-fhd`), `Band Sports FHD` (`ntctv-band-sports-fhd`), `GOAT TV 01` (`ntctv-goat-tv-01`) e `X SPORTS FHD` (`ntctv-x-sports-fhd`).

### Teste do recurso stream

Foram consultados sete IDs reais: ESPN FHD, Premiere Clubes FHD, SporTV 1 FHD, Band Sports FHD, as duas entradas NSports FHD e F1 Live.

- Todos os sete requests `/stream/tv/{id}.json` retornaram uma resposta com exatamente uma entrada em `streams` e campo `url` presente.
- Isso confirma que os IDs retornados pelo catálogo são aceitos pelo recurso stream.
- Os nomes de stream retornados continham caracteres que o terminal Windows não exibiu corretamente; não registrar esses nomes como rótulos confiáveis.
- Não foi testada reprodução efetiva no player nativo Nuvio, portanto disponibilidade do endpoint não equivale a reprodução confirmada.

### Conclusões e comparação com Veyra

- NTC TV também entrega catálogo paginado e IDs que podem ser usados dinamicamente, sem cadastro manual.
- NTC tem 1.886 itens nesta varredura; Veyra tem 6.252 itens na varredura completa anterior. Os totais são específicos das capturas e podem mudar com atualizações dos provedores.
- NTC retorna duplicatas reais com IDs distintos, inclusive duas entradas NSports FHD; o Guide deve preservar a origem e cada ID.
- A paginação precisa ser descoberta por provedor: não assumir que `pageSize` do manifesto corresponda ao número real de itens retornados nem aplicar o mesmo incremento a todos os addons.

### Próxima etapa

Repetir a auditoria nos catálogos restantes (Bsweb TV, Tvvio e TVPlay), validando catálogo geral/esportivo, paginação, nomes, IDs duplicados e recurso stream. Depois comparar as fontes entre provedores sem deduplicar ocorrências distintas. A integração com o player nativo continua sendo uma verificação separada.


## Terceiro e quarto provedores testados: Tvvio e TVPlay (01/12/2026)

Os manifestos foram consultados nos hosts correspondentes aos logos fornecidos pelo usuário, acrescentando `/manifest.json`. Ambos responderam HTTP 200.

### Manifestos confirmados

**Tvvio**
- URL: `https://c69e439124f3-tvvio.baby-beamup.club/manifest.json`.
- ID `community.tvvio`, versão `2.1.0`.
- Catálogos: `tvvio` e catálogos separados de filmes/séries, variedades, notícias, esportes, canais abertos, infantil e religiosos.
- Catálogo esportivo: `tvvio.esportes`.

**TVPlay**
- URL: `https://c69e439124f3-tvplay.baby-beamup.club/manifest.json`.
- ID `community.tvplay`, versão `2.3.1`.
- Catálogos: `tvplay`, `tvplay.jogos` e catálogos separados de filmes/séries, variedades, esportes, infantil, A Fazenda, abertos, documentários e notícias.
- Catálogo esportivo: `tvplay.esportes`.
- Catálogo adicional de jogos: `tvplay.jogos`.

### Catálogos esportivos

| Provedor | Catálogo | Itens retornados |
|---|---|---:|
| Tvvio | `tvvio.esportes` | 59 |
| TVPlay | `tvplay.esportes` | 54 |
| TVPlay | `tvplay.jogos` | 40 |

Nos três catálogos, a resposta inicial já trouxe todos os itens observados; os testes com `skip=100` e `skip=200` retornaram zero. Não foi necessária paginação para essas respostas.

Exemplos reais do Tvvio: Band Sports (`ec:bandsports`), Canal GOAT (`ec:canalgoat`), CazéTV (`ec:cazetv`), Combate (`ec:combate`), DAZN (`ec:dazn`), ESPN e ESPN 2 a 6 (`ec:espn`, `ec:espn2` ...), Premiere 2 a 8 e Premiere Clubes (`ec:premiere2` ... `ec:premiereclubes`), SporTV 1 a 3 e SportyNet/Xsports.

Exemplos reais do TVPlay: Band Sports, CazeTV 1 a 3, Combate, ESPN e ESPN 2 a 6, Premiere 1 a 8, SportyNet, SporTV 1 a 4, UFC Fight Pass e XSports. Os IDs são do namespace `ec:`, como declarado no manifesto.

O catálogo `tvplay.jogos` retornou 40 itens com IDs no formato `jogo:{id}` e categorias de modalidades/competições. Exemplos incluem confrontos de futebol e partidas de outras modalidades. Esse catálogo é separado dos canais esportivos e não deve ser misturado ao inventário de fontes de transmissão.

### Testes de stream

Foram consultados IDs reais de canais nos dois provedores:

- Tvvio: Band Sports, GOAT, CazéTV, Combate, DAZN, ESPN, Premiere 2, Premiere Clubes, SporTV e Xsports.
- TVPlay: Band Sports, CazeTV, Combate, ESPN, Premiere 1, SporTV, UFC Fight Pass e XSports.

Nos exemplos testados, as respostas continham uma fonte direta com URL e também uma segunda entrada informativa/promocional sem URL. A inspeção detalhada de `ec:espn` confirmou essa estrutura: uma primeira opção de transmissão direta e uma segunda mensagem de apoio ao projeto, que **não é uma fonte de reprodução**. O Guide deverá filtrar entradas sem `url` antes de oferecer uma opção ao usuário.

A consulta `ec:premiere` no Tvvio retornou zero streams; o catálogo Tvvio lista Premiere 2 a 8 e Premiere Clubes, não Premiere 1. A resposta TVPlay para `ec:premiereclubes` apresentou uma estrutura inconsistente na contagem automatizada e não deve ser tratada como validada até inspeção específica. Os demais exemplos listados acima retornaram uma URL direta.

### Catálogo geral do TVPlay

O catálogo geral `tvplay` retornou 145 itens na primeira resposta e 45 em `skip=100`; `skip=200` retornou zero. Como o primeiro retorno já excede 100 itens e o offset 100 pode sobrepor registros, não usar `pageSize` presumido: comparar IDs entre páginas e confirmar a estratégia antes de fazer varredura geral. Para o inventário de canais esportivos, o catálogo dedicado `tvplay.esportes` é suficiente na captura observada.

### Conclusões

- Tvvio e TVPlay oferecem catálogos esportivos separados, com dezenas de itens e IDs reais.
- Os dois provedores retornam URLs no recurso `stream`; o Guide precisa descartar entradas promocionais sem URL.
- Há diferenças entre os catálogos: por exemplo, Tvvio lista Premiere Clubes e Premiere 2–8, enquanto TVPlay lista Premiere 1–8.
- O catálogo esportivo é uma fonte melhor para o inventário inicial do que varrer o catálogo geral inteiro.
- A consulta de stream ainda não prova reprodução no player nativo Nuvio.

### Próxima etapa

Auditar o Bsweb TV. O URL exato do manifesto ainda não foi confirmado nesta sessão; não inferir o host a partir de imagens/logo. Depois, consolidar os inventários dos quatro provedores testados e seguir para validação de streams e integração com o player nativo.


## Quinto provedor testado: Bsweb TV (01/12/2026)

O host do Bsweb TV foi identificado a partir do identificador presente nas URLs de assets do manifesto e confirmado por resolução DNS e resposta HTTP no computador Windows conectado do usuário. Não foi necessário pedir que o usuário copiasse o URL do manifesto.

### Manifesto confirmado

- URL: `https://938d58123f80-bswebtv.baby-beamup.club/manifest.json`.
- HTTP 200.
- ID: `m3u.bswebtv.addon`.
- Nome: Bsweb TV.
- Versão retornada no teste atual: `4.7.0-5759` (o manifesto compartilhado anteriormente pelo usuário indicava `4.7.0-5756`; o servidor já está em versão mais recente).
- Recursos: `catalog`, `stream`, `meta`.
- Tipo: `tv`; prefixo de IDs: `m3u`.
- Catálogo esportivo: `esportes`; sem extras declarados para paginação ou pesquisa.

### Catálogo Esportes

Requisição: `GET /catalog/tv/esportes.json`.

- HTTP 200; resposta com 25 itens em `metas`.
- Como o manifesto não declara paginação, a contagem documentada é a resposta completa observada; não foi presumido suporte a offsets.
- Os 25 itens, IDs e resultados do teste individual de stream:

| Canal | ID | Stream com URL |
|---|---|---:|
| Band Sports | `m3u:esportes:0` | 1 |
| CazéTV | `m3u:esportes:1` | 1 |
| Combate | `m3u:esportes:2` | 1 |
| DAZN | `m3u:esportes:3` | 1 |
| ESPN | `m3u:esportes:4` | 1 |
| ESPN 2 | `m3u:esportes:5` | 1 |
| ESPN 3 | `m3u:esportes:6` | 1 |
| ESPN 4 | `m3u:esportes:7` | 1 |
| ESPN 5 | `m3u:esportes:8` | 1 |
| ESPN 6 | `m3u:esportes:9` | 1 |
| GE TV | `m3u:esportes:10` | 1 |
| N Sports | `m3u:esportes:11` | 1 |
| Nosso Futebol | `m3u:esportes:12` | 1 |
| Premiere Clubes | `m3u:esportes:13` | 1 |
| Premiere 2 | `m3u:esportes:14` | 1 |
| Premiere 3 | `m3u:esportes:15` | 1 |
| Premiere 4 | `m3u:esportes:16` | 1 |
| Premiere 5 | `m3u:esportes:17` | 1 |
| Premiere 6 | `m3u:esportes:18` | 1 |
| Premiere 7 | `m3u:esportes:19` | 1 |
| Premiere 8 | `m3u:esportes:20` | 1 |
| SporTV | `m3u:esportes:21` | 1 |
| SporTV 2 | `m3u:esportes:22` | 1 |
| SporTV 3 | `m3u:esportes:23` | 1 |
| Xsports | `m3u:esportes:24` | 1 |

### Testes de stream e conclusão

Foram consultados os 25 IDs retornados pelo catálogo usando `GET /stream/tv/{id}.json`. **Todos os 25 requests retornaram uma entrada em `streams` com campo `url` presente.** Não foram observadas falhas nesses testes.

Isso confirma disponibilidade de URL no recurso stream para os 25 itens no momento da captura. Não comprova reprodução efetiva de cada URL no player nativo Nuvio; essa validação continua separada.

### Estado da auditoria dos provedores

Com o Bsweb TV, a auditoria de catálogos esportivos e endpoints stream foi executada para Veyra, NTC TV, Tvvio, TVPlay e Bsweb TV. Manter os nomes, IDs e a origem de cada ocorrência, sem deduplicar canais iguais entre addons. A disponibilidade de URL no endpoint deve continuar separada da confirmação de reprodução no player.


## Primeira implementação do coletor de catálogos (01/12/2026)

Foram adicionados:

- `config/providers.json`: configuração dos cinco manifestos e dos catálogos esportivos auditados.
- `scripts/collect-provider-catalogs.js`: consulta o manifesto em tempo de execução, valida o recurso `catalog` e o tipo `tv`, localiza o catálogo configurado e coleta os metadados.
- `scripts/collect-provider-catalogs.test.js`: testes de normalização dos metadados e preservação de IDs duplicados por nome.
- Comando `npm run collect:providers`.
- Saída prevista: `data/provider-catalogs.json`.

### Paginação configurada

| Provedor | Catálogo | Estratégia observada |
|---|---|---|
| Veyra | `veyra_canais` | offsets de 100 em 100 |
| NTC TV | `ntctv-live` | offsets de 200 em 200 |
| Tvvio | `tvvio.esportes` | resposta única na auditoria |
| TVPlay | `tvplay.esportes` | resposta única na auditoria |
| Bsweb TV | `esportes` | resposta única na auditoria |

O coletor não grava IDs de canais no código: cada `channelId` e `channelName` é extraído da resposta atual do catálogo. Também não elimina ocorrências repetidas. A configuração guarda somente os endereços dos manifestos, o identificador do catálogo e a estratégia de paginação observada.

### Limite que permanece

A lista atual contém os cinco provedores conhecidos e auditados. Isso ainda não equivale a descobrir automaticamente todos os addons instalados no Nuvio do usuário. A API oficial observada não expõe essa lista ao addon remoto. A coleta de catálogos também não prova que um stream reproduz no player nativo; essa validação continua separada.

Os testes automatizados foram adicionados ao projeto, mas ainda precisam ser executados no ambiente Node do projeto/CI antes de considerar esta etapa validada de ponta a ponta.


## Associação dinâmica entre eventos e catálogos (01/12/2026)

Foi criado `scripts/build-event-sources.js`, que lê o feed de partidas e o inventário atualizado dos catálogos, aplica o matcher conservador e gera `data/event-sources.json`.

- Para cada canal indicado pela fonte do evento, registra todas as ocorrências correspondentes nos provedores.
- Preserva addon, ID e nome originais.
- Não une ocorrências com IDs diferentes, mesmo quando o nome é igual.
- Não cria correspondência para canais ausentes do catálogo.
- Não persiste URL temporária de stream nessa etapa.

O arquivo gerado representa correspondência de metadados do catálogo. A consulta ao recurso `stream` e a reprodução efetiva no player Nuvio continuam sendo etapas distintas.

Também foi adicionado `.github/workflows/test.yml` para executar `npm ci` e `npm test` em pushes, pull requests e execução manual.

### Validação pendente

A tentativa de executar clone, instalação, testes e coleta real pelo computador conectado ainda não retornou resultado do agente remoto. Portanto, não declarar os testes ou a coleta como aprovados até obter logs. A automação de CI foi adicionada, mas o resultado da primeira execução ainda precisa ser conferido.


## Resolução de streams para partidas (01/12/2026)

Foi implementado `scripts/resolve-event-streams.js` para consultar o recurso stream apenas dos candidatos associados às partidas atuais em `data/event-sources.json`.

- Resolve o manifesto correto relacionando `addonId` e `catalogId` dos catálogos coletados com `config/providers.json`.
- Consulta `/stream/tv/{channelId}.json` com limite de concorrência.
- Faz uma consulta por par único addon/ID durante cada execução, sem eliminar as ocorrências na resposta final.
- Mantém somente streams com URL HTTP ou HTTPS e descarta entradas promocionais sem URL ou esquemas não reproduzíveis por HTTP.
- Registra falhas individualmente, sem interromper a resolução dos outros canais.
- Emite o resultado JSON no stdout e o resumo no stderr; não grava URLs temporárias no repositório.

Os testes cobrem filtragem de URLs, reutilização de consultas para IDs repetidos, preservação de IDs iguais em addons diferentes e falhas isoladas.

**Limite mantido:** URL disponível no endpoint não significa reprodução confirmada no player nativo. A integração com o player continua bloqueada até validar uma bridge/ação oficial.
