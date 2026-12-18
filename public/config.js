// Configuracao publica de runtime — USE ERP.
//
// Contem apenas valores publicos: o URL do projeto e a chave anon
// (publishable). A protecao dos dados vem do RLS no banco, nao do sigilo
// destes valores, que ja ficam visiveis no JS de qualquer deployment.
//
// index.html carrega este arquivo ANTES do app, e
// src/integrations/supabase/config.ts da prioridade a ele sobre as variaveis
// VITE_*. E o que mantem o site publicado funcionando quando o ambiente de
// build nao recebe as variaveis VITE_SUPABASE_*.
//
// A instalacao local (Docker) pode injetar seus proprios valores antes deste
// arquivo, por isso cada campo so e preenchido se ainda estiver vazio.
//
// NUNCA grave segredos aqui: chaves privadas, strings de conexao, JWTs ou
// tokens. O gate SEC-02 continua vetando tudo isso neste arquivo.
(function () {
  var cfg = (window.__USE_ERP_CONFIG__ = window.__USE_ERP_CONFIG__ || {});

  if (!cfg.SUPABASE_URL) {
    cfg.SUPABASE_URL = "https://arcuhqdiydlvekanychw.supabase.co";
  }

  if (!cfg.SUPABASE_PUBLISHABLE_KEY) {
    cfg.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_erAI4XGhMrsH-gghMugZbA_hr3C2rtB";
  }
})();
