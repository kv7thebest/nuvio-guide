# Rei dos Canais: avaliação de compatibilidade como provedor de streams

**Resultado: não habilitado como quinto provedor.** A integração permanece restrita a enriquecimento de catálogo/EPG. Não há evidência verificável suficiente para classificar qualquer `embeds[].embed_url` como stream direto autorizado e compatível com o player Nuvio.

## Evidências verificadas

1. O adaptador `scripts/integrations/reidoscanais-adapter.js` normaliza cada embed e conserva somente os campos informativos `provider` e `quality`. O campo `embed_url` é descartado deliberadamente. Portanto, o snapshot gerado não contém os valores de URL necessários para examinar protocolo, host, MIME/formato, redirecionamentos, autenticação ou DRM.
2. A execução do workflow **Update sports events** `51109017705` (commit de referência `fb4c0941fcda7c1e4fd7074fb722e8aed951b5f2`) concluiu com sucesso, mas os campos de ambiente `REI_DOS_CANAIS_API_URL` e `REI_DOS_CANAIS_ALLOWED_HOSTS` apareceram vazios no log do passo de build. Isso indica que esses secrets não estavam disponíveis para aquela execução. Nenhuma requisição válida à API Rei dos Canais foi demonstrada por esse workflow.
3. Não existe `data/reidoscanais-catalog.json` nem `addon/catalog/channel/reidoscanais.json` na branch examinada. Assim, não há registros importados que permitam uma classificação de URLs.
4. O adaptador atual não produz objetos de stream. O roteador usa a configuração estática dos provedores e o adaptador genérico existente; os metadados EPG não são consumidos pela rota crítica como fontes de reprodução.

## Classificação dos embeds

| Categoria | Resultado | Fundamentação |
| --- | --- | --- |
| A. Stream direto HLS/MP4 autorizado | **Não comprovado** | Nenhum `embed_url` foi preservado ou observado; não há URL, Content-Type ou contrato de reprodução para validar. |
| B. Player HTML/iframe/página intermediária | **Não comprovado** | Não há URL nem resposta HTTP observável para identificar HTML, iframe ou execução de JavaScript. |
| C. Autenticação/DRM/restrição de acesso | **Não comprovado** | Não foi possível inspecionar respostas, cabeçalhos, política de acesso ou documentação do provedor. |

A ausência de evidência não permite declarar que todos os embeds são incompatíveis; também não autoriza tratá-los como streams.

## Interface necessária para futura integração

A integração só poderá ser reavaliada com uma interface oficial e autorizada que forneça explicitamente objetos de stream destinados a reprodução externa pelo Nuvio/Stremio, contendo pelo menos:

- URL direta HTTPS para formato documentado e aceito pelo player (por exemplo, HLS `.m3u8` ou MP4);
- identificação do canal e, quando aplicável, da partida;
- qualidade/formato e cabeçalhos de reprodução documentados;
- confirmação de que o acesso e a reprodução por players externos são permitidos;
- documentação sobre expiração, autenticação e eventuais restrições.

Uma página de player, iframe ou campo genérico `embed_url` não satisfaz esse contrato. Não será feita extração de mídia de HTML, resolução de players de terceiros, nem contorno de autenticação ou DRM.

## Compatibilidade preservada

Nenhuma alteração foi feita no roteador, no adaptador genérico de streams, na configuração dos quatro provedores ou nos seus IDs. A ordem continua `fenix-tv → froststream → ntc-tv → bsweb-tv`; o orçamento global permanece em 46 subrequests. Rei dos Canais não foi adicionado ao array de streams nem à configuração de provedores.

## Verificação adicional de acesso HTTP (2026-12-22)

Foram tentadas aberturas HTTP dos endereços públicos informados:

- `https://api.reidoscanais.love/channels`
- `https://rdcanais.pro/`

O mecanismo de acesso web retornou que ambos os endereços não estavam acessíveis neste ambiente. Não foi obtido status HTTP, `Content-Type`, cabeçalho `Location`, corpo JSON/HTML, URL de embed real ou manifesto HLS. Portanto, esta tentativa não permite afirmar se a API responde, se há redirecionamentos ou se algum embed entrega mídia direta.

Também foi verificado o estado do computador remoto disponível para uma requisição HTTP controlada: o dispositivo `Kv7` estava offline (último contato há 499 horas). Não havia, nesta execução, um cliente HTTP remoto utilizável. Nenhuma tentativa de contornar autenticação, executar player de terceiros ou seguir destinos não autorizados foi realizada.

**Resultado desta rodada:** cenário C — natureza e compatibilidade dos embeds não comprovadas por limitação de acesso ao endpoint e de execução HTTP. Não foram encontrados formatos de mídia; isso significa ausência de formatos comprovados, não prova de que a API não os ofereça.

## Decisão e impacto desta rodada

Nenhum código de provedor foi adicionado. Os quatro provedores existentes, seus IDs e sua ordem relativa permanecem intactos; o orçamento global permanece em 46 subrequests. A posição futura solicitada para Rei dos Canais só poderá ser aplicada após confirmação de uma interface pública/autorizada que forneça uma URL HTTPS de mídia direta compatível com o player. Até lá, o provedor não deve ser configurado nem anunciado como funcional.
