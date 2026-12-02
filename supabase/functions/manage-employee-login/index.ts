import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const respond = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return respond(405, { error: "Method not allowed." });

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceRoleKey) {
      return respond(500, { error: "Supabase function secrets are not configured." });
    }

    const token = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return respond(401, { error: "Authentication is required." });

    const admin = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: userResult, error: userError } = await admin.auth.getUser(token);
    if (userError || !userResult.user) return respond(401, { error: "Invalid or expired session." });

    const { data: actor, error: actorError } = await admin
      .from("employees")
      .select("id, role, status")
      .eq("auth_user_id", userResult.user.id)
      .maybeSingle();
    if (actorError) return respond(500, { error: "Could not verify the employee role." });
    if (!actor || actor.status !== "active" || actor.role !== "admin") {
      return respond(403, { error: "Only an active admin can manage login credentials." });
    }

    const body = await request.json();
    const employeeId = typeof body.employeeId === "string" ? body.employeeId.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" && body.password.length > 0
      ? body.password
      : undefined;

    if (!employeeId || employeeId.length > 80) return respond(400, { error: "Employee ID is invalid." });
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return respond(400, { error: "A valid login email is required." });
    }
    if (password && (password.length < 8 || password.length > 128)) {
      return respond(400, { error: "Password must be between 8 and 128 characters." });
    }

    const { data: employee, error: employeeError } = await admin
      .from("employees")
      .select("id, email, auth_user_id")
      .eq("id", employeeId)
      .maybeSingle();
    if (employeeError) return respond(500, { error: "Could not load the employee account." });

    const { data: employees, error: emailLookupError } = await admin
      .from("employees")
      .select("id, email");
    if (emailLookupError) return respond(500, { error: "Could not verify the login email." });
    if (employees?.some((row) =>
      row.id !== employeeId && String(row.email ?? "").trim().toLowerCase() === email
    )) {
      return respond(409, { error: "This email is already used by another employee." });
    }

    if (!employee) {
      if (!password) return respond(400, { error: "A password is required to create a login account." });
      const { error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (error) return respond(400, { error: error.message });
      return respond(200, { ok: true, accountCreated: true });
    }

    const previousEmail = String(employee.email ?? "").trim().toLowerCase();
    const emailChanged = previousEmail !== email;
    if (!employee.auth_user_id && !password) {
      return respond(400, { error: "A password is required to create this employee's login account." });
    }
    if (employee.auth_user_id && !emailChanged && !password) {
      return respond(400, { error: "No login credential changes were provided." });
    }

    if (emailChanged) {
      const { error } = await admin
        .from("employees")
        .update({ email })
        .eq("id", employeeId);
      if (error) return respond(400, { error: error.message });
    }

    if (!employee.auth_user_id) {
      if (!password) return respond(400, { error: "A password is required to create this employee's login account." });
      const { error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (error) {
        if (emailChanged) {
          const { error: rollbackError } = await admin
            .from("employees")
            .update({ email: previousEmail })
            .eq("id", employeeId);
          if (rollbackError) {
            return respond(500, { error: `Account creation failed and the employee email could not be restored: ${rollbackError.message}` });
          }
        }
        return respond(400, { error: error.message });
      }
      return respond(200, { ok: true, accountCreated: true });
    }

    const update: { email?: string; email_confirm?: boolean; password?: string } = {};
    if (emailChanged) {
      update.email = email;
      update.email_confirm = true;
    }
    if (password) update.password = password;

    const { error } = await admin.auth.admin.updateUserById(employee.auth_user_id, update);
    if (error) {
      if (emailChanged) {
        const { error: rollbackError } = await admin
          .from("employees")
          .update({ email: previousEmail })
          .eq("id", employeeId);
        if (rollbackError) {
          return respond(500, { error: `Login update failed and the employee email could not be restored: ${rollbackError.message}` });
        }
      }
      return respond(400, { error: error.message });
    }

    return respond(200, { ok: true, accountCreated: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected request failure.";
    return respond(400, { error: message });
  }
});
