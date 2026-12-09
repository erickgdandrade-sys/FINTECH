import { createClient } from "@supabase/supabase-js";

export const SUPABASE_URL = "https://wjoeybgveetniyixreok.supabase.co";
// chave pública (publishable): pode ficar no app; o acesso é protegido pelas regras (RLS) do banco
export const SUPABASE_KEY = "sb_publishable_lTOdFba7-rmtiXe5uLfcBg_zQfkNXhp";

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

export const emailFor = (username: string) => `${username.trim().toLowerCase()}@missoes-a-dois.app`;

export interface Profile {
  id: string;
  username: string;
  display_name: string;
  partner_id: string | null;
}

export interface Item {
  id: string;
  kind: "task" | "mission";
  created_by: string;
  assigned_to: string;
  title: string;
  note: string;
  category: string;
  lat: number | null;
  lng: number | null;
  place: string;
  reward: string;
  due_at: string | null;
  status: "pending" | "active" | "done";
  done_at: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
}

export async function signUp(username: string, password: string, name: string) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY },
    body: JSON.stringify({ username, password, name }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || "Não foi possível criar a conta");
}

export async function signIn(username: string, password: string) {
  const { error } = await sb.auth.signInWithPassword({ email: emailFor(username), password });
  if (error) throw new Error(/invalid/i.test(error.message) ? "Usuário ou senha incorretos" : error.message);
}

/** Uma 2ª sessão independente só para o serviço em segundo plano (evita conflito de refresh token). */
export async function backgroundSession(username: string, password: string) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY },
    body: JSON.stringify({ email: emailFor(username), password }),
  });
  if (!res.ok) return null;
  const j = await res.json();
  return j.refresh_token as string;
}
