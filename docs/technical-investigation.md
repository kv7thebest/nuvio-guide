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
