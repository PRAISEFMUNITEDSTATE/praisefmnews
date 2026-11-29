# Praise FM News — v2.0

Portal editorial em inglês, com foco nos Estados Unidos. Layout, logotipo, busca avançada e favoritos preservados. Projeto independente da rádio.

## Testar no Windows
1. Instale o Node.js 22 (22.12 ou mais recente da série 22).
2. Extraia o ZIP em uma pasta. Abra `INICIAR_PRAISE_FM_NEWS.bat` para instalar dependências e iniciar o servidor.
3. Abra http://localhost:3000 no navegador. A primeira consulta RSS pode demorar alguns segundos.

Alternativa pelo terminal, na pasta que contém package.json:
```
npm install
npm run dev
```
Para validar uma versão de produção local: `npm run lint`, `npm run build`, `npm start`.

## Publicar na Vercel
Crie um NOVO repositório no GitHub com o conteúdo desta pasta (não substitua o site da rádio). Importe esse repositório na Vercel, selecione Vite, Node.js 22, comando de build `npm run build` e diretório de saída `dist`. O arquivo `vercel.json` já contém os parâmetros do frontend e das funções. Use `npm install` como Install Command se desejar npm em vez de Bun. Faça o deploy e teste os endpoints abaixo.

O plano Hobby da Vercel é reservado a uso pessoal/não comercial. Verifique a elegibilidade do portal se houver publicidade ou patrocínio. Consulte https://vercel.com/docs/plans/hobby. Não há garantia de hospedagem gratuita ilimitada.

## API (JSON)
- GET `/api/news`: notícias, fontes, categorias, data da última atualização bem-sucedida e estado dos feeds.
- GET `/api/news/search?q=NBA&category=Sports`: busca de notícias.
- POST `/api/news/refresh`: atualização manual (intervalo mínimo de 60 segundos por instância).
- GET `/api/news/health`: diagnóstico de RSS, HTTP 503 em falha geral.
- GET `/api/news/bulletins?limit=5`: seleção das manchetes mais recentes, com título, resumo, fonte, URL, data e categoria, para uso editorial.
- GET `/api/news/bulletins?category=Sports&limit=10`: seleção esportiva para pesquisa do Praise FM Recap. Não contém placares estruturados nem narração pronta.
- POST `/api/news/live-search` e `/api/news/context`: opcionais, desativados por padrão.

As manchetes são consultadas sob demanda; navegador sincroniza a cada cinco minutos quando a página está visível. Cache em memória por instância e cache CDN para as listagens. Não há banco de dados persistente ou tarefa em segundo plano. Instâncias distintas podem ter snapshots diferentes; a API de busca pode diferir temporariamente da lista principal. Notícias sem data válida são descartadas. Se a fonte falhar, o portal mostra o último snapshot disponível, quando existir, ou informa a falha. A classificação Christian News é baseada no feed de busca do Google News; não representa validação editorial.

## Inteligência artificial (opcional)
A leitura RSS é independente do Gemini. Não é necessário cadastrar chave para o portal básico. Para uso local, copie `.env.example` para `.env`; na Vercel, use Settings > Environment Variables. Para ativar, defina ENABLE_PUBLIC_AI=true, GEMINI_API_KEY e GEMINI_MODEL (um modelo disponível para sua conta com Google Search). Não publique a chave no GitHub. Antes de expor IA ao público, implemente autenticação, limite distribuído e limite de gasto no provedor; o limite local do código não protege todas as instâncias.

## Embed no site da rádio
Após publicar, substitua a URL de exemplo pelo domínio REAL do portal:
```html
<iframe src="https://SEU-PORTAL.vercel.app" title="Praise FM News" style="width:100%;height:1000px;border:0" loading="lazy"></iframe>
```
Mantenha o player fora do iframe para não interromper a reprodução. Confira as políticas de incorporação do domínio publicado antes de integrar. O botão Listen Live do portal aponta para https://praisefmradio.vercel.app.

## Antes de colocar no ar
Verifique os termos de republicação de cada fonte RSS, especialmente imagens e uso comercial. Resumos e manchetes não constituem autorização de retransmissão; use os links para a matéria original. O JSON não é um roteiro de locução e não gera áudio automaticamente.

Validação desta entrega: análise sintática TypeScript/TSX, configuração JSON e integridade do ZIP. A instalação de dependências não pôde ser executada neste ambiente por falha de DNS do npm (EAI_AGAIN). Build, checagem de tipos completa, feeds reais, Gemini e deploy precisam ser testados no seu computador ou na plataforma. O arquivo original não foi alterado.
