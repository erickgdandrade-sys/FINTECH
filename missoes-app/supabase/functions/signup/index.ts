import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let body: { username?: string; password?: string; name?: string };
  try { body = await req.json(); } catch { return json({ error: "Dados inválidos" }, 400); }
  const username = String(body.username ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  const name = String(body.name ?? "").trim().slice(0, 40) || username;
  if (!/^[a-z0-9_.]{3,20}$/.test(username)) return json({ error: "Usuário: 3 a 20 letras minúsculas, números, _ ou ." }, 400);
  if (password.length < 6 || password.length > 72) return json({ error: "Senha precisa ter pelo menos 6 caracteres" }, 400);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const { data: taken } = await admin.from("profiles").select("id").eq("username", username).maybeSingle();
  if (taken) return json({ error: "Esse usuário já existe" }, 409);

  const { data, error } = await admin.auth.admin.createUser({
    email: `${username}@missoes-a-dois.app`,
    password,
    email_confirm: true,
    user_metadata: { username, name },
  });
  if (error || !data.user) {
    const msg = /already/i.test(error?.message ?? "") ? "Esse usuário já existe" : "Não foi possível criar a conta";
    return json({ error: msg }, 400);
  }
  const { error: pe } = await admin.from("profiles").insert({ id: data.user.id, username, display_name: name });
  if (pe) {
    await admin.auth.admin.deleteUser(data.user.id);
    return json({ error: "Esse usuário já existe" }, 409);
  }
  return json({ ok: true });
});
