# HqRead — Leitor de HQs (PWA)

Leitor de quadrinhos **mobile-first (PWA)** em Next.js com efeito realista de virar páginas como um livro 3D, integrado ao **Google Drive** e com suporte a arquivos locais.

## Recursos

- **Formatos suportados:** `PDF`, `CBR` (RAR4/RAR5 via WebAssembly) e `CBZ` (ZIP).
- **Modo Livro 3D:** virada de página realista (`page-flip`), com 1 página no celular em pé e livro aberto (2 páginas) em telas maiores/paisagem.
- **Modo Zoom:** leitura confortável de balões de texto pequenos no celular.
- **Google Drive integrado:** navega por pastas e subpastas compartilhadas, exibe capas em miniatura, busca por nome e carrega PDFs sob demanda via *HTTP Range Requests*.
- **Continuar lendo:** salva automaticamente a página atual no aparelho.
- **PWA instalável:** adicione à tela inicial no Android ou iOS para usar em tela cheia.

## Configuração local

1. Instale as dependências:
   ```bash
   npm install
   ```

2. Crie o arquivo `.env.local` baseado em `.env.example`:
   ```env
   GOOGLE_DRIVE_API_KEY=sua_chave_google_cloud_aqui
   NEXT_PUBLIC_DEFAULT_DRIVE_FOLDER_ID=1wE5ePfzZkIHa-RADBEpkB_FWAJowI2K6
   ```

3. Rode em desenvolvimento:
   ```bash
   npm run dev
   ```

## Deploy na Vercel (para abrir no celular de qualquer lugar)

1. Suba este repositório no GitHub.
2. Importe o projeto na [Vercel](https://vercel.com/).
3. Em **Environment Variables**, adicione `GOOGLE_DRIVE_API_KEY` com sua chave do Google Cloud.
4. Faça o deploy e abra o link no celular → **"Adicionar à tela inicial"**.
