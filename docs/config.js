// Configuração pública da app. Estes três valores PODEM estar num repositório público:
// a chave "anon" do Supabase só dá acesso ao que as regras de segurança (RLS) permitem.
// NUNCA colocar aqui a chave "service_role", a chave do Gemini nem a chave VAPID privada.
// A vapidPublicKey gera-se em ferramentas/chaves.html (ver README, secção 6).
//
// Enquanto supabaseUrl estiver vazio, a app corre em modo de demonstração (dados só neste browser).
export const CONFIG = {
  supabaseUrl: "https://tzalhyrjsmuwrtpxknvm.supabase.co",
  supabaseAnonKey: "sb_publishable_WzMyMEN5pICAa1djMVrt2w_4xbC7CHf",
  vapidPublicKey: "",
};
