import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, x-cakto-timestamp, x-cakto-signature", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const timingSafeEqual = (left: string, right: string) => {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  if (a.length !== b.length) return false;
  let result = 0;
  for (let index = 0; index < a.length; index++) result |= a[index] ^ b[index];
  return result === 0;
};

async function isValidSignature(rawBody: string, timestamp: string, signature: string, secret: string) {
  if (!timestamp || !signature || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${rawBody}`));
  const hex = Array.from(new Uint8Array(digest)).map((value) => value.toString(16).padStart(2, "0")).join("");
  return timingSafeEqual(signature, `v1=${hex}`);
}

const asArray = (value: unknown) => Array.isArray(value) ? value : [value];
const amount = (value: unknown) => typeof value === "number" ? value : Number(value ?? 0);
const identifier = (value: unknown) => typeof value === "string" || typeof value === "number" ? String(value) : "";

async function getCaktoAccessToken() {
  const clientId = Deno.env.get("CLIENT_ID");
  const clientSecret = Deno.env.get("CLIENT_SECRET");
  if (!clientId || !clientSecret) throw new Error("Credenciais OAuth da Cakto não configuradas.");
  const response = await fetch("https://api.cakto.com.br/public_api/token/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || typeof result.access_token !== "string") throw new Error("Não foi possível autenticar na API da Cakto.");
  return result.access_token as string;
}

async function getCaktoSubscription(subscriptionId: string) {
  try {
    const token = await getCaktoAccessToken();
    const response = await fetch(`https://api.cakto.com.br/public_api/subscriptions/${encodeURIComponent(subscriptionId)}/`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    console.warn("[cakto-webhook] Não foi possível consultar a próxima cobrança na Cakto", { subscriptionId, error: error instanceof Error ? error.message : "unknown" });
    return null;
  }
}

async function cancelCaktoSubscription(subscriptionId: string) {
  const token = await getCaktoAccessToken();
  const response = await fetch(`https://api.cakto.com.br/public_api/subscriptions/${encodeURIComponent(subscriptionId)}/cancel/`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const result = await response.json().catch(() => ({}));
  const detail = String(result?.detail ?? result?.message ?? "");
  if (!response.ok && !(response.status === 400 && /já cancelad|already cancel/i.test(detail))) {
    throw new Error(detail || "A Cakto não permitiu cancelar a assinatura anterior.");
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const rawBody = await req.text();
    const secret = Deno.env.get("CAKTO_WEBHOOK_SECRET");
    const ouroId = Deno.env.get("CAKTO_PLAN_OURO_ID");
    const prataId = Deno.env.get("CAKTO_PLAN_PRATA_ID");
    if (!secret || !ouroId || !prataId) return json({ error: "Webhook não configurado" }, 500);
    const timestamp = req.headers.get("X-Cakto-Timestamp") ?? "";
    const signature = req.headers.get("X-Cakto-Signature") ?? "";
    if (!(await isValidSignature(rawBody, timestamp, signature, secret))) return json({ error: "Assinatura inválida" }, 401);
    const payload = JSON.parse(rawBody);
    if (!(typeof payload.secret === "string" && timingSafeEqual(payload.secret, secret))) return json({ error: "Webhook não autorizado" }, 401);
    payload.secret = "[redacted]";
    const event = String(payload.event ?? "").toLowerCase();
    if (event === "checkout_abandonment") return json({ ok: true, ignored: event });

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const productPlanCache = new Map<string, string | null>();
    const lookupPlan = async (productId: string) => {
      if (!productId) return null;
      if (productPlanCache.has(productId)) return productPlanCache.get(productId) ?? null;
      const response = await fetch(`https://api.cakto.com.br/public_api/products/${encodeURIComponent(productId)}/`, { headers: { Authorization: `Bearer ${await getCaktoAccessToken()}` } });
      const product = response.ok ? await response.json().catch(() => null) : null;
      const normalizedName = String(product?.name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      const resolved = /\bouro\b/.test(normalizedName) ? "ouro" : /\bprata\b/.test(normalizedName) ? "prata" : null;
      productPlanCache.set(productId, resolved);
      return resolved;
    };
    const records = asArray(payload.data);
    if (event === "refund_requested" || event === "dispute_defense_requested") return json({ ok: true, ignored: event });
    for (const data of records) {
      if (!data || typeof data !== "object") continue;
      const record = data as Record<string, any>;
      const email = String(record.customer?.email ?? record.customer_email ?? record.customerEmail ?? "").trim().toLowerCase();
      const customerUserId = identifier(record.external_id ?? record.externalId ?? record.metadata?.user_id ?? record.customer?.metadata?.user_id);
      if (!email && !customerUserId) continue;
      const eventId = `${String(record.id ?? record.refId ?? customerUserId ?? email ?? "unknown")}:${event}`;
      let profile: { id: string } | null = null;
      if (customerUserId) {
        const { data: profileById, error: profileByIdError } = await admin.from("profiles").select("id").eq("id", customerUserId).maybeSingle();
        if (profileByIdError) throw profileByIdError;
        profile = profileById;
      }
      if (!profile) {
        const { data: profileByEmail, error: profileError } = await admin.from("profiles").select("id").ilike("email", email).maybeSingle();
        if (profileError) throw profileError;
        profile = profileByEmail;
      }
      if (!profile) {
        console.warn("[cakto-webhook] Pagamento não vinculado: comprador sem conta localizada", { event, eventId });
        continue;
      }
      const subscriptionObject = record.subscription && typeof record.subscription === "object" ? record.subscription : null;
      const subscriptionId = identifier(subscriptionObject?.id ?? record.subscription_id ?? (typeof record.subscription === "string" ? record.subscription : null));
      const customerId = identifier(record.customer?.id ?? record.customer_id);
      let linkedSubscription: { usuario_id: string; plano: string } | null = null;
      if (subscriptionId) {
        const { data: matchingSubscription, error: matchingSubscriptionError } = await admin.from("assinaturas").select("usuario_id, plano").eq("cakto_subscription_id", subscriptionId).maybeSingle();
        if (matchingSubscriptionError) throw matchingSubscriptionError;
        if (matchingSubscription && matchingSubscription.usuario_id !== profile.id) {
          throw new Error("A assinatura Cakto informada já está vinculada a outro usuário.");
        }
        if (matchingSubscription) linkedSubscription = matchingSubscription;
      }
      const { data: adminRole, error: roleError } = await admin.from("user_roles").select("user_id").eq("user_id", profile.id).eq("role", "admin").maybeSingle();
      if (roleError) throw roleError;
      if (adminRole) {
        const { error } = await admin.from("assinaturas").upsert({ usuario_id: profile.id, plano: "ouro", status: "ativo", valor_mensal: 0, data_congelamento: null, excluir_dados_em: null, data_inadimplencia: null, dias_inadimplente: 0, cancel_at_period_end: false }, { onConflict: "usuario_id" });
        if (error) throw error;
        continue;
      }

      const offerObject = record.offer && typeof record.offer === "object" ? record.offer : null;
      const productObject = record.product && typeof record.product === "object" ? record.product : null;
      const planIdentifiers = [
        identifier(offerObject?.id), identifier(offerObject?.short_id), identifier(productObject?.id),
        identifier(productObject?.short_id), identifier(record.product_id), identifier(record.offer_id),
        identifier(record.checkout), identifier(record.offer), identifier(record.product),
        identifier(subscriptionObject?.offer?.id ?? subscriptionObject?.offer), identifier(subscriptionObject?.product?.id ?? subscriptionObject?.product),
      ].filter(Boolean);
      const offerNames = [offerObject?.name, productObject?.name, subscriptionObject?.offer_name, subscriptionObject?.product_name, subscriptionObject?.offer?.name, subscriptionObject?.product?.name].filter((value) => typeof value === "string").join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      let plan = planIdentifiers.includes(ouroId) || /\bouro\b/.test(offerNames)
        ? "ouro"
        : planIdentifiers.includes(prataId) || /\bprata\b/.test(offerNames)
          ? "prata"
          : linkedSubscription?.plano === "ouro" || linkedSubscription?.plano === "prata"
            ? linkedSubscription.plano
            : null;
      if (!plan && (event === "purchase_approved" || event.startsWith("subscription_"))) {
        const productIdentifier = identifier(productObject?.id ?? record.product_id ?? record.product ?? subscriptionObject?.product);
        const offerIdentifier = identifier(offerObject?.id ?? record.offer_id ?? record.checkout ?? subscriptionObject?.offer);
        plan = await lookupPlan(productIdentifier) ?? await lookupPlan(offerIdentifier);
        if (!plan && subscriptionId) {
          const caktoSubscription = await getCaktoSubscription(subscriptionId);
          const subscriptionProductId = identifier(typeof caktoSubscription?.product === "object" ? caktoSubscription.product.id : caktoSubscription?.product);
          const subscriptionOfferId = identifier(typeof caktoSubscription?.offer === "object" ? caktoSubscription.offer.id : caktoSubscription?.offer);
          const subscriptionNames = [caktoSubscription?.product_name, caktoSubscription?.offer_name, caktoSubscription?.product?.name, caktoSubscription?.offer?.name].filter((value) => typeof value === "string").join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
          plan = /\bouro\b/.test(subscriptionNames) ? "ouro" : /\bprata\b/.test(subscriptionNames) ? "prata" : await lookupPlan(subscriptionProductId) ?? await lookupPlan(subscriptionOfferId);
        }
      }
      const paidEvents = ["purchase_approved", "subscription_renewed", "subscription_late_recovered"];
      const lateEvents = ["subscription_late", "subscription_renewal_refused", "subscription_paused"];
      const canceledEvents = ["subscription_canceled", "refund", "chargeback"];
      if (!paidEvents.includes(event) && !lateEvents.includes(event) && !canceledEvents.includes(event) && event !== "subscription_created") continue;

      const { data: existingEvent, error: existingEventError } = await admin.from("cakto_webhook_events").select("event_id").eq("event_id", eventId).maybeSingle();
      if (existingEventError) throw existingEventError;
      if (existingEvent) {
        if (paidEvents.includes(event) && (!plan || (event === "purchase_approved" && !subscriptionId))) continue;
        if (subscriptionId) {
          const { data: appliedSubscription, error: appliedSubscriptionError } = await admin.from("assinaturas").select("cakto_subscription_id, plano, status, proxima_renovacao, data_ultima_cobranca").eq("usuario_id", profile.id).maybeSingle();
          if (appliedSubscriptionError) throw appliedSubscriptionError;
          const expectedStatus = lateEvents.includes(event) ? "inadimplente" : canceledEvents.includes(event) ? "cancelado" : "ativo";
          const currentPeriodPaid = Boolean(appliedSubscription?.proxima_renovacao && new Date(appliedSubscription.proxima_renovacao).getTime() > Date.now());
          const alreadyRenewed = (event === "subscription_renewed" || event === "subscription_late_recovered") && appliedSubscription?.cakto_subscription_id === subscriptionId && appliedSubscription.status === "ativo" && currentPeriodPaid && appliedSubscription.data_ultima_cobranca && new Date(appliedSubscription.data_ultima_cobranca).getTime() >= new Date(record.createdAt ?? 0).getTime();
          if (event !== "subscription_created" && (alreadyRenewed || (appliedSubscription?.cakto_subscription_id === subscriptionId && appliedSubscription?.status === expectedStatus && (!plan || appliedSubscription.plano === plan || canceledEvents.includes(event) || lateEvents.includes(event))))) continue;
        } else if (event !== "purchase_approved") continue;
      }

      if (canceledEvents.includes(event)) {
        if (event === "subscription_canceled") {
          if (!subscriptionId) {
            console.warn("[cakto-webhook] Evento de cancelamento ignorado: assinatura sem identificador", { event, eventId });
            continue;
          }
          const { data: currentSubscription, error: currentSubscriptionError } = await admin.from("assinaturas").select("proxima_renovacao, plano, status").eq("usuario_id", profile.id).eq("cakto_subscription_id", subscriptionId).maybeSingle();
          if (currentSubscriptionError) throw currentSubscriptionError;
          if (!currentSubscription) {
            const { error: eventError } = await admin.from("cakto_webhook_events").insert({ event_id: eventId, event_name: event, payload });
            if (eventError && eventError.code !== "23505") throw eventError;
            continue;
          }
          const canceledAt = new Date().toISOString();
          const periodStillPaid = Boolean(currentSubscription.proxima_renovacao && new Date(currentSubscription.proxima_renovacao).getTime() > Date.now());
          const { error } = await admin.from("assinaturas").update({ status: "cancelado", cancel_at_period_end: periodStillPaid, data_congelamento: periodStillPaid ? null : canceledAt, excluir_dados_em: periodStillPaid ? null : new Date(Date.now() + 60 * 86400000).toISOString(), data_inadimplencia: null }).eq("usuario_id", profile.id).eq("cakto_subscription_id", subscriptionId);
          if (error) throw error;
        } else {
          const orderSubscriptionId = identifier(subscriptionObject?.id ?? record.subscription_id);
          const { data: currentSubscription, error: currentSubscriptionError } = await admin.from("assinaturas").select("cakto_subscription_id, proxima_renovacao").eq("usuario_id", profile.id).maybeSingle();
          if (currentSubscriptionError) throw currentSubscriptionError;
          if (currentSubscription?.cakto_subscription_id && orderSubscriptionId === currentSubscription.cakto_subscription_id) {
            const isRefundOrChargeback = event === "refund" || event === "chargeback";
            const periodStillPaid = !isRefundOrChargeback && currentSubscription.proxima_renovacao && new Date(currentSubscription.proxima_renovacao).getTime() > Date.now();
            if (!periodStillPaid) {
              const canceledAt = new Date().toISOString();
              const { error } = await admin.from("assinaturas").update({ plano: "gratis", status: "cancelado", cancel_at_period_end: false, data_congelamento: canceledAt, excluir_dados_em: new Date(Date.now() + 60 * 86400000).toISOString(), data_inadimplencia: canceledAt, proxima_renovacao: canceledAt }).eq("usuario_id", profile.id).eq("cakto_subscription_id", currentSubscription.cakto_subscription_id);
              if (error) throw error;
            }
          }
        }
      } else if (lateEvents.includes(event)) {
        if (event === "subscription_resumed") {
          const { data: currentSubscription, error: currentSubscriptionError } = await admin.from("assinaturas").select("cakto_subscription_id").eq("usuario_id", profile.id).maybeSingle();
          if (currentSubscriptionError) throw currentSubscriptionError;
          if (currentSubscription?.cakto_subscription_id === subscriptionId) {
            const { error } = await admin.from("assinaturas").update({ status: "inadimplente", data_inadimplencia: new Date().toISOString(), data_congelamento: new Date().toISOString(), excluir_dados_em: new Date(Date.now() + 60 * 86400000).toISOString() }).eq("usuario_id", profile.id).eq("cakto_subscription_id", subscriptionId);
            if (error) throw error;
          }
        }
        if (!subscriptionId) {
          console.warn("[cakto-webhook] Evento de status ignorado: assinatura sem identificador", { event, eventId});
          continue;
        }
        const caktoSubscription = await getCaktoSubscription(subscriptionId);
        const renewalDate = identifier(caktoSubscription?.next_payment_date ?? subscriptionObject?.next_payment_date) || null;
        const lateSince = record.createdAt ?? new Date().toISOString();
        const frozenAt = new Date().toISOString();
        const { data: currentSubscription, error: currentSubscriptionError } = await admin.from("assinaturas").select("cakto_subscription_id, plano, proxima_renovacao").eq("usuario_id", profile.id).maybeSingle();
        if (currentSubscriptionError) throw currentSubscriptionError;
        if (currentSubscription?.cakto_subscription_id === subscriptionId) {
          const { error } = await admin.from("assinaturas").update({ status: "inadimplente", data_inadimplencia: lateSince, data_congelamento: frozenAt, excluir_dados_em: new Date(Date.now() + 60 * 86400000).toISOString(), cakto_customer_id: customerId || null, proxima_renovacao: renewalDate }).eq("usuario_id", profile.id).eq("cakto_subscription_id", subscriptionId);
          if (error) throw error;
        } else {
          console.warn("[cakto-webhook] Evento de atraso ignorado: assinatura não corresponde à ativa do usuário", { event, eventId, subscriptionId });
        }
      } else if (event === "subscription_created") {
        // A criação da assinatura não confirma pagamento; o acesso só muda em eventos pagos.
      } else if (event === "subscription_resumed") {
        const { data: currentSubscription, error: currentSubscriptionError } = await admin.from("assinaturas").select("cakto_subscription_id").eq("usuario_id", profile.id).maybeSingle();
        if (currentSubscriptionError) throw currentSubscriptionError;
        if (currentSubscription?.cakto_subscription_id === subscriptionId && subscriptionId) {
          const { error } = await admin.from("assinaturas").update({ status: "inadimplente", data_inadimplencia: new Date().toISOString(), data_congelamento: new Date().toISOString(), excluir_dados_em: new Date(Date.now() + 60 * 86400000).toISOString() }).eq("usuario_id", profile.id).eq("cakto_subscription_id", subscriptionId);
          if (error) throw error;
        }
      } else if (paidEvents.includes(event) && plan) {
        const { data: currentSubscription, error: currentSubscriptionError } = await admin.from("assinaturas").select("cakto_subscription_id, plano, status, data_inicio_plano, proxima_renovacao").eq("usuario_id", profile.id).maybeSingle();
        if (currentSubscriptionError) throw currentSubscriptionError;
        const previousSubscriptionId = identifier(currentSubscription?.cakto_subscription_id);
        const isPlanChange = Boolean(previousSubscriptionId && subscriptionId && previousSubscriptionId !== subscriptionId && currentSubscription?.plano !== plan);
        const isSamePlanReplacement = Boolean(previousSubscriptionId && subscriptionId && previousSubscriptionId !== subscriptionId && currentSubscription?.plano === plan && ["inadimplente", "cancelado", "expirado"].includes(String(currentSubscription?.status)));

        if ((event === "subscription_renewed" || event === "subscription_late_recovered") && previousSubscriptionId && subscriptionId && previousSubscriptionId !== subscriptionId && !isPlanChange && !isSamePlanReplacement) {
          const { error: eventError } = await admin.from("cakto_webhook_events").insert({ event_id: eventId, event_name: event, payload });
          if (eventError && eventError.code !== "23505") throw eventError;
          continue;
        }

        const caktoSubscription = subscriptionId ? await getCaktoSubscription(subscriptionId) : null;
        if (event !== "purchase_approved" && caktoSubscription?.status && !["active", "late", "trial"].includes(String(caktoSubscription.status))) {
          const { error: eventError } = await admin.from("cakto_webhook_events").insert({ event_id: eventId, event_name: event, payload });
          if (eventError && eventError.code !== "23505") throw eventError;
          continue;
        }
        const paidAt = record.paidAt ?? new Date().toISOString();
        const monthlyValue = amount(caktoSubscription?.amount ?? subscriptionObject?.amount ?? offerObject?.price ?? record.baseAmount ?? record.amount);
        const paymentValue = amount(record.amount ?? record.baseAmount ?? monthlyValue);
        const shouldCancelPrevious = Boolean((isPlanChange || isSamePlanReplacement) && previousSubscriptionId && !["inadimplente", "cancelado", "expirado"].includes(String(currentSubscription?.status)));
        const paymentDate = subscriptionObject?.next_payment_date ?? caktoSubscription?.next_payment_date ?? record.due_date ?? null;
        const { error: subscriptionError } = await admin.from("assinaturas").upsert({ usuario_id: profile.id, plano: plan, status: "ativo", cakto_subscription_id: subscriptionId || null, cakto_customer_id: customerId || null, metodo_pagamento: record.paymentMethod ?? "hosted_checkout", proxima_renovacao: paymentDate, data_ultima_cobranca: paidAt, data_inicio_plano: currentSubscription?.plano === plan && currentSubscription?.data_inicio_plano ? currentSubscription.data_inicio_plano : paidAt, valor_mensal: monthlyValue, cancel_at_period_end: false, data_congelamento: null, excluir_dados_em: null, data_inadimplencia: null, dias_inadimplente: 0 }, { onConflict: "usuario_id" });
        if (subscriptionError) throw subscriptionError;
        const { error: profileUpdateError } = await admin.from("profiles").update({ plan_type: plan }).eq("id", profile.id);
        if (profileUpdateError) throw profileUpdateError;
        if (shouldCancelPrevious) {
          try {
            await cancelCaktoSubscription(previousSubscriptionId);
          } catch (error) {
            console.error("[cakto-webhook] Plano novo ativado, mas o cancelamento do plano anterior falhou", { userId: profile.id, previousSubscriptionId, error: error instanceof Error ? error.message : "unknown" });
          }
        }
        const { data: existingPayment, error: existingPaymentError } = await admin.from("pagamentos").select("id").eq("usuario_id", profile.id).eq("plano", plan).eq("status", "pago").eq("data_pagamento", paidAt).maybeSingle();
        if (existingPaymentError) throw existingPaymentError;
        if (!existingPayment) {
          const { error: paymentError } = await admin.from("pagamentos").insert({ usuario_id: profile.id, valor: paymentValue, plano: plan, status: "pago", metodo: record.paymentMethod ?? "hosted_checkout", data_pagamento: paidAt });
          if (paymentError) throw paymentError;
        }
      }

      const { error: eventError } = await admin.from("cakto_webhook_events").insert({ event_id: eventId, event_name: event, payload });
      if (eventError && eventError.code !== "23505") throw eventError;
    }
    return json({ ok: true });
  } catch (error) {
    console.error("[cakto-webhook] Falha ao processar evento", { error: error instanceof Error ? error.message : "unknown" });
    return json({ error: error instanceof Error ? error.message : "Webhook inválido" }, 500);
  }
});
