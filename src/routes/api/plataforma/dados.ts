import { createFileRoute } from "@tanstack/react-router";
import { MAX_SAVED_DATA_LENGTH } from "@/lib/platform/save-errors";
import { challengeAccountSchema } from "@/lib/prop-firms";
import { deviceAllowed } from "@/lib/device-access.server";
import { gunzipSync } from "node:zlib";
import { decodeStoredAppData, STORED_GZIP_PREFIX } from "@/lib/platform/stored-app-data.server";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

type SupabaseAdminModule = typeof import("@/integrations/supabase/client.server");
let supabaseAdminModulePromise: Promise<SupabaseAdminModule> | undefined;

function getSupabaseAdmin() {
  // Reuse one lazy import across simultaneous requests; this also keeps the server-only
  // client out of the browser bundle while avoiding duplicate concurrent module loads.
  supabaseAdminModulePromise ??= import("@/integrations/supabase/client.server");
  return supabaseAdminModulePromise;
}

async function authenticatedUser(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return null;
  const { supabaseAdmin } = await getSupabaseAdmin();
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  return error || !data.user ? null : data.user;
}

function compareStates(before: Record<string, unknown> | null, next: string) {
  const changes: Array<{ field: string; previous: unknown; next: unknown }> = [];
  let operation: Record<string, unknown> | undefined;
  let operationChanged = false;
  let operationRemoved = false;
  let removedOperation: Record<string, unknown> | undefined;
  try {
    const after = JSON.parse(next) as Record<string, unknown>;
    const walk = (a: unknown, b: unknown, path: string) => {
      if (path === "activeTab" || path === "log" || path.startsWith("log.") || changes.length >= 20) return;
      if (a && b && typeof a === "object" && typeof b === "object") {
        if (Array.isArray(a) && Array.isArray(b)) {
          for (let i = 0; i < Math.min(a.length, b.length) && changes.length < 20; i++) walk(a[i], b[i], path ? path + "." + i : String(i));
          if (a.length !== b.length && changes.length < 20) changes.push({ field: path + ".length", previous: a.length, next: b.length });
          return;
        }
        if (!Array.isArray(a) && !Array.isArray(b)) {
          const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
          for (const key of keys) walk((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], path ? path + "." + key : key);
          return;
        }
      }
      if (a !== b && (a === null || ["string", "number", "boolean", "undefined"].includes(typeof a))
        && (b === null || ["string", "number", "boolean", "undefined"].includes(typeof b))) {
        changes.push({ field: path.slice(0, 180), previous: a ?? null, next: b ?? null });
      }
    };
    if (before) walk(before, after, "");
    const beforeLog = before && Array.isArray(before.log) ? before.log as Array<Record<string, unknown>> : [];
    const afterLog = Array.isArray(after.log) ? after.log as Array<Record<string, unknown>> : [];
    const oldOperation = beforeLog.at(-1);
    const newOperation = afterLog.at(-1);
    operationChanged = JSON.stringify(oldOperation ?? null) !== JSON.stringify(newOperation ?? null);
    operationRemoved = beforeLog.length > afterLog.length;
    if (operationRemoved && oldOperation) {
      removedOperation = { asset: oldOperation.asset, day: oldOperation.day, type: oldOperation.tipo };
    }
    if (operationChanged && newOperation) {
      operation = { asset: newOperation.asset, day: newOperation.day, type: newOperation.tipo };
    }
    return { changes, operation, operationChanged, operationRemoved, removedOperation, initialSave: !before };
  } catch {
    return { changes: [], operation: undefined, operationChanged: false, operationRemoved: false, removedOperation: undefined, initialSave: !before };
  }
}

function numericChanges(before: Record<string, unknown> | null, next: Record<string, unknown>) {
  const changes: Array<{ banca_id: string; campo: string; valor_antigo: number; valor_novo: number }> = [];
  if (!before) return changes;
  const bancas = (doc: Record<string, unknown>) => Array.isArray(doc.bancas)
    ? doc.bancas.filter((b): b is Record<string, unknown> => !!b && typeof b === "object" && !Array.isArray(b))
    : [{ id: "legado", state: doc }];
  const oldBancas = bancas(before);
  const walk = (oldValue: unknown, newValue: unknown, campo: string, bancaId: string) => {
    if (typeof oldValue === "number" && typeof newValue === "number") {
      if (Number.isFinite(oldValue) && Number.isFinite(newValue) && oldValue !== newValue) {
        changes.push({ banca_id: bancaId, campo, valor_antigo: oldValue, valor_novo: newValue });
      }
      return;
    }
    if (!oldValue || !newValue || typeof oldValue !== "object" || typeof newValue !== "object") return;
    if (Array.isArray(oldValue) !== Array.isArray(newValue)) return;
    for (const key of Object.keys(newValue)) {
      if (!Object.prototype.hasOwnProperty.call(oldValue, key)) continue;
      walk((oldValue as Record<string, unknown>)[key], (newValue as Record<string, unknown>)[key], campo ? `${campo}.${key}` : key, bancaId);
    }
  };
  for (const banca of bancas(next)) {
    if (typeof banca.id !== "string") continue;
    const oldBanca = oldBancas.find((b) => b.id === banca.id)
      ?? (!Array.isArray(before.bancas) ? oldBancas[0] : undefined);
    if (oldBanca) walk(oldBanca.state, banca.state, "", banca.id);
  }
  return changes;
}

export const Route = createFileRoute("/api/plataforma/dados")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const user = await authenticatedUser(request);
        if (!user) return json({ error: "unauthorized" }, 401);
        let body: unknown;
        let bodyParseFailed = false;
        try { body = await request.json(); } catch { bodyParseFailed = true; }
        const incomingEncoding = body && typeof body === "object" ? (body as Record<string, unknown>).encoding : undefined;

        const { supabaseAdmin } = await getSupabaseAdmin();
        const [deviceCheck, termsCheck, profileResult, previousResult] = await Promise.all([
          deviceAllowed(request, user.id).then(allowed => ({ allowed })).catch(() => ({ error: true })),
          import("@/lib/terms.server")
            .then(({ getTermsStatusForUser }) => getTermsStatusForUser(user.id))
            .then(status => ({ status })).catch(() => ({ error: true })),
          supabaseAdmin.from("profiles").select("approved,rejected").eq("id", user.id).maybeSingle(),
          supabaseAdmin.from("app_data").select(incomingEncoding === "gzip-base64" ? "version" : "data,version").eq("user_id", user.id).maybeSingle()
            .overrideTypes<{ version: number; data?: string } | null, { merge: false }>(),
        ]);

        if ("error" in deviceCheck) return json({ error: "device_unavailable" }, 503);
        if (!deviceCheck.allowed) return json({ error: "unauthorized" }, 403);
        if ("error" in termsCheck) return json({ error: "terms_verification_unavailable" }, 503);
        if (!termsCheck.status.accepted) return json({ error: "terms_acceptance_required" }, 403);

        if (bodyParseFailed) return json({ error: "invalid_json" }, 400);
        if (!body || typeof body !== "object" || typeof (body as Record<string, unknown>).data !== "string" || !Object.prototype.hasOwnProperty.call(body, "expectedVersion") || !((body as Record<string, unknown>).expectedVersion === null || (Number.isSafeInteger((body as Record<string, unknown>).expectedVersion) && Number((body as Record<string, unknown>).expectedVersion) >= 1))) {
          return json({ error: "invalid_body" }, 400);
        }
        let value = (body as { data: string }).data;
        let storedValue = value;
        if (incomingEncoding !== undefined) {
          if ((body as { encoding?: unknown }).encoding !== "gzip-base64" || value.length > 20_000_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
            return json({ error: "invalid_body" }, 400);
          }
          storedValue = STORED_GZIP_PREFIX + value;
          try {
            value = gunzipSync(Buffer.from(value, "base64"), { maxOutputLength: 100_000_000 }).toString("utf8");
          } catch {
            return json({ error: "invalid_body" }, 400);
          }
        }
        const expectedVersion = (body as { data: string; expectedVersion: number | null }).expectedVersion;
        if (value.length > MAX_SAVED_DATA_LENGTH) return json({ error: "payload_too_large" }, 413);
        let parsedState: Record<string, unknown>;
        try {
          const parsed = JSON.parse(value);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "invalid_state" }, 400);
          parsedState = parsed as Record<string, unknown>;
          if (Array.isArray(parsedState.bancas) && parsedState.bancas.some((banca: unknown) => {
            if (!banca || typeof banca !== "object" || Array.isArray(banca)) return false;
            const record = banca as Record<string, unknown>;
            return Object.prototype.hasOwnProperty.call(record, "ativo")
              && record.ativo !== "nasdaq" && record.ativo !== "ouro";
          })) return json({ error: "invalid_asset" }, 400);
          if (Array.isArray(parsedState.bancas) && parsedState.bancas.some((banca: unknown) => {
            if (!banca || typeof banca !== "object") return true;
            const account = (banca as Record<string, unknown>).challengeAccount;
            return account !== undefined && !challengeAccountSchema.safeParse(account).success;
          })) return json({ error: "invalid_state" }, 400);
          const states = Array.isArray(parsedState.bancas)
            ? parsedState.bancas.map((banca: unknown) =>
                banca && typeof banca === "object" ? (banca as Record<string, unknown>).state : null)
            : [parsedState];
          if (!states.length || !states.every((state: unknown) => {
            if (!state || typeof state !== "object" || Array.isArray(state)) return false;
            const assets = (state as Record<string, unknown>).assets as Record<string, unknown> | undefined;
            const nasdaq = assets?.nasdaq as Record<string, unknown> | undefined;
            const ouro = assets?.ouro as Record<string, unknown> | undefined;
            return !!nasdaq && Array.isArray(nasdaq.days) && !!ouro && Array.isArray(ouro.days);
          })) {
            return json({ error: "invalid_state" }, 400);
          }
        } catch {
          return json({ error: "invalid_state" }, 400);
        }

        const { data: profile, error: profileError } = profileResult;
        if (profileError || !profile?.approved || profile.rejected) return json({ error: "account_not_approved" }, 403);
        const { data: previousRow, error: readError } = previousResult;
        if (readError) {
          console.error("[strategy] previous state read failed", readError.message);
          return json({ error: "read_failed" }, 500);
        }

        let saveError: { message: string } | null = null;
        let databaseTimedOut = false;
        // Um statement_timeout pode ser transitório (contenção momentânea no banco).
        // Repetimos somente esse caso, uma vez, mantendo o mesmo expectedVersion:
        // se a primeira transação foi cancelada, a segunda pode gravar sem conflito.
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          const startedAt = Date.now();
          if (expectedVersion === null) {
            if (previousRow) return json({ error: "version_conflict", version: previousRow.version }, 409);
            const result = await supabaseAdmin.from("app_data").insert({
              user_id: user.id, data: storedValue, version: 1, updated_at: new Date().toISOString(),
            });
            saveError = result.error;
            if (saveError && /duplicate|unique/i.test(saveError.message)) return json({ error: "version_conflict" }, 409);
          } else {
            const result = await supabaseAdmin.from("app_data").update({
              data: storedValue, version: expectedVersion + 1, updated_at: new Date().toISOString(),
            }).eq("user_id", user.id).eq("version", expectedVersion).select("version").maybeSingle();
            saveError = result.error;
            if (!saveError && !result.data) return json({ error: "version_conflict", version: previousRow?.version ?? null }, 409);
          }

          if (!saveError) break;
          const isStatementTimeout = /statement timeout|canceling statement due to statement timeout/i.test(saveError.message);
          console.error("[strategy] state save attempt failed", {
            attempt,
            elapsed_ms: Date.now() - startedAt,
            payload_bytes: Buffer.byteLength(value, "utf8"),
            reason: isStatementTimeout ? "statement_timeout" : "database_write_failed",
          });
          if (!isStatementTimeout || attempt === 2) {
            databaseTimedOut = isStatementTimeout;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 400));
        }

        if (saveError) {
          console.error("[strategy] state save failed", databaseTimedOut ? "statement_timeout_after_retry" : "database_write_failed");
          const { error: auditError } = await supabaseAdmin.from("audit_logs").insert({
            user_id: user.id,
            category: "strategy",
            action: "strategy.save_failed",
            outcome: "failed",
            details: { reason: databaseTimedOut ? "database_statement_timeout" : "database_write_failed" },
          });
          if (auditError) console.error("[audit] failed-save event could not be stored", auditError.message);
          return json({ error: databaseTimedOut ? "database_timeout" : "save_failed" }, databaseTimedOut ? 503 : 500);
        }

        let previousState: Record<string, unknown> | null = null;
        try {
          const decodedPrevious = incomingEncoding === "gzip-base64" ? null : decodeStoredAppData(previousRow?.data ?? null);
          previousState = decodedPrevious ? JSON.parse(decodedPrevious) as Record<string, unknown> : null;
        } catch {
          console.error("[activity] previous state could not be decoded for logging");
        }

        try {
          const changes = numericChanges(previousState, parsedState);
          for (let i = 0; i < changes.length; i += 100) {
            const { error } = await supabaseAdmin.from("activity_logs").insert(changes.slice(i, i + 100).map((details) => ({
              user_id: user.id, action: "update", details,
            })));
            if (error) console.error("[activity] numeric change logging failed");
          }
        } catch {
          // O estado já foi salvo; falhas no log nunca alteram o resultado.
          console.error("[activity] numeric change logging failed");
        }

        try {
        const diff = incomingEncoding === "gzip-base64" ? null : compareStates(previousState, value);
        if (diff && (diff.initialSave || diff.changes.length || diff.operationChanged)) {
          const { error: auditError } = await supabaseAdmin.from("audit_logs").insert({
            user_id: user.id,
            category: "strategy",
            action: diff.operationRemoved ? "strategy.undo" : diff.operationChanged ? "strategy.action" : "strategy.updated",
            outcome: "success",
            details: {
              changes: diff.changes,
              operation: diff.operation,
              operation_removed: diff.removedOperation,
              initial_state_saved: diff.initialSave,
            } as { [key: string]: import("@/integrations/supabase/types").Json | undefined },
          });
          if (auditError) console.error("[audit] strategy change could not be stored", auditError.message);
        }
        } catch {
          console.error("[audit] strategy change logging failed");
        }
        return json({ ok: true, version: expectedVersion === null ? 1 : expectedVersion + 1 });
      },
    },
  },
});
