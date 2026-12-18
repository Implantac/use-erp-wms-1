import { auth, defineMcp } from "@lovable.dev/mcp-js";
import whoamiTool from "./tools/whoami";
import searchProductsTool from "./tools/search-products";
import listPayablesTool from "./tools/list-payables";
import listOrdersTool from "./tools/list-orders";
import getOrderTool from "./tools/get-order";

// Resolve o issuer a partir do URL injetado no ambiente de execução. Não fixe
// project refs no bundle ou no manifest: cada instalação deve anunciar o próprio Auth.
// SUPABASE_URL é disponibilizada pela Edge Function; VITE_SUPABASE_URL mantém
// compatibilidade com a execução de desenvolvimento do MCP.
const configuredSupabaseUrl =
  (typeof process !== "undefined" ? process.env.SUPABASE_URL : undefined) ??
  import.meta.env.VITE_SUPABASE_URL ??
  "";
const issuer = configuredSupabaseUrl
  ? `${new URL(configuredSupabaseUrl).origin}/auth/v1`
  : "https://project-ref-unset.supabase.co/auth/v1";

export default defineMcp({
  name: "use-sistemas-erp-mcp",
  title: "Use Sistemas ERP",
  version: "0.1.0",
  instructions:
    "Ferramentas do ERP Use Sistemas (multi-tenant, RLS por empresa). " +
    "Use `whoami` para confirmar o usuário conectado. " +
    "Use `search_products` para consultar o cadastro de produtos. " +
    "Use `list_payables` para revisar contas a pagar por status e vencimento. " +
    "Use `list_orders` para consultar pedidos comerciais por status e intervalo de datas. " +
    "Use `get_order` para obter um pedido específico (com itens) pelo seu UUID. " +
    "Todas as consultas respeitam o escopo de empresa do usuário autenticado.",
  auth: auth.oauth.issuer({
    issuer,
    acceptedAudiences: "authenticated",
  }),
  tools: [whoamiTool, searchProductsTool, listPayablesTool, listOrdersTool, getOrderTool],
});
