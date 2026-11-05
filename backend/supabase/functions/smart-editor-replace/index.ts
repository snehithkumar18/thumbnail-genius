import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buildCacheKey,
  getCache,
  setCache,
  runImageProviders,
  loadImagePartFromUrl,
  isPaidUser,
} from "./aiRouter.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const SMART_EDITOR_CREDITS: Record<string, number> = {
  AUTO_DETECT: 0,
  REPLACE_TEXT: 5,
  REPLACE_BACKGROUND: 6,
  REPLACE_PERSON: 7,
  REPLACE_OBJECT: 6,
  UPSCALE_4K: 2,
};

const SMART_EDITOR_API_COSTS_USD: Record<string, number> = {
  AUTO_DETECT: 0.006,
  REPLACE_TEXT: 0.046,
  REPLACE_BACKGROUND: 0.056,
  REPLACE_PERSON: 0.064,
  REPLACE_OBJECT: 0.046,
  UPSCALE_4K: 0.002,
};

const extractFalImageUrl = (payload: any): string | null => {
  return (
    payload?.output?.images?.[0]?.url ||
    payload?.output?.image?.url ||
    payload?.images?.[0]?.url ||
    payload?.data?.images?.[0]?.url ||
    payload?.image?.url ||
    payload?.data?.image?.url ||
    payload?.image ||
    null
  );
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Not authenticated" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SB_SERVICE_ROLE_JWT") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabaseAnonKey = Deno.env.get("SB_ANON_JWT") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? supabaseServiceKey;
    const falApiKey = Deno.env.get("FAL_KEY");

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey);
    const supabaseUser = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: authError } = await supabaseUser.auth.getUser();
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Invalid token" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const {
      session_id,
      layer_id,
      edit_type,
      current_image_url,
      instruction,
      replacement_image_url,
      user_id
    } = await req.json();

    if (user.id !== user_id) {
        return new Response(JSON.stringify({ error: "Unauthorized user" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const checkUrl = (u: string | null | undefined) => {
      if (!u || u.startsWith('data:image/')) return true;
      try {
        const parsed = new URL(u);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
        const h = parsed.hostname.toLowerCase();
        if (h === 'localhost' || h === '127.0.0.1' || h.startsWith('169.254.') || h.startsWith('10.') || h.startsWith('192.168.')) return false;
        return true;
      } catch { return false; }
    };

    if (!checkUrl(current_image_url) || !checkUrl(replacement_image_url)) {
      return new Response(JSON.stringify({ error: "Invalid or forbidden image URL host" }), { status: 400, headers: corsHeaders });
    }

    const costKey = edit_type.toUpperCase();
    const creditCost = SMART_EDITOR_CREDITS[costKey] || 0;
    const apiCost = SMART_EDITOR_API_COSTS_USD[costKey] || 0;

    // Check credits manually just to be safe
    const { data: creditsData } = await supabaseAdmin
        .from('user_credits')
        .select('*')
        .eq('user_id', user.id)
        .single();
    
    if (!creditsData || creditsData.credits_remaining < creditCost) {
        return new Response(JSON.stringify({ error: "Insufficient credits" }), { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const hasSubscriptionPlan = ["basic", "creator", "pro", "studio"].includes(creditsData.plan_type);
    const allowPaidFallback = hasSubscriptionPlan;

    const cacheKey = await buildCacheKey("smart-editor-replace", {
      edit_type,
      instruction,
      current_image_url,
      replacement_image_url,
    });
    const inputHash = cacheKey.split(":").slice(2).join(":");
    const cached = await getCache(supabaseAdmin, cacheKey);

    let resultImageUrl = cached?.image_url || null;
    let modelUsed = cached?.model_used || "unknown";
    let provider = cached?.provider || "cache";

    if (!resultImageUrl) {
      const openaiApiKey = Deno.env.get("OPENAI_API_KEY");
      const userIsPaid = isPaidUser(creditsData?.plan_type);

      if (userIsPaid && openaiApiKey) {
        try {
          console.log("[smart-editor-replace] Paid user detected, routing to gpt-image-2.5-sunburst via OpenAI API...");
          const formData = new FormData();
          formData.append("model", "gpt-image-2.5-sunburst");
          formData.append("prompt", instruction || "Edit image");
          formData.append("quality", "medium");
          formData.append("n", "1");

          const sourceResp = await fetch(current_image_url);
          if (sourceResp.ok) {
            const sourceBlob = await sourceResp.blob();
            formData.append("image[]", sourceBlob, "source.png");

            if (replacement_image_url) {
              const replacementResp = await fetch(replacement_image_url);
              if (replacementResp.ok) {
                const replacementBlob = await replacementResp.blob();
                formData.append("image[]", replacementBlob, "reference.png");
              }
            }

            const openaiResp = await fetch("https://api.openai.com/v1/images/edits", {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${openaiApiKey}`,
              },
              body: formData,
            });

            if (openaiResp.ok) {
              const openaiData = await openaiResp.json();
              const base64Image = openaiData?.data?.[0]?.b64_json;
              const imageUrlFromRes = openaiData?.data?.[0]?.url;

              if (imageUrlFromRes) {
                resultImageUrl = imageUrlFromRes;
                modelUsed = "gpt-image-2.5-sunburst";
                provider = "openai";
              } else if (base64Image) {
                resultImageUrl = `data:image/png;base64,${base64Image}`;
                modelUsed = "gpt-image-2.5-sunburst";
                provider = "openai";
              }
            } else {
              const errTxt = await openaiResp.text();
              console.error("[smart-editor-replace] OpenAI edit API failed:", openaiResp.status, errTxt);
            }
          }
        } catch (err) {
          console.error("[smart-editor-replace] Paid model gpt-image-2.5-sunburst failed, falling back to free pipeline:", err);
        }
      }

      if (!resultImageUrl) {
        const baseImage = await loadImagePartFromUrl(current_image_url);
        const images = replacement_image_url
          ? [baseImage, await loadImagePartFromUrl(replacement_image_url)]
          : [baseImage];

        const pollinationsPrompt = replacement_image_url
          ? `${instruction} Reference image: ${replacement_image_url}`
          : instruction;

        const result = await runImageProviders(supabaseAdmin, {
          gemini: {
            prompt: instruction,
            aspectRatio: "16:9",
            imageSize: "1K",
            images,
          },
          pollinations: {
            prompt: pollinationsPrompt,
            width: 1280,
            height: 720,
            model: "kontext",
            imageUrl: current_image_url,
          },
          allowPaidFallback,
          paidFallback: async () => {
            if (!falApiKey) throw new Error("FAL_KEY not configured");

            let modelPath = "";
            let falInput: Record<string, unknown> = {};

            if (edit_type === "replace_text") {
              modelPath = "fal-ai/flux-pro/kontext";
              falInput = { prompt: instruction, image_url: current_image_url, strength: 0.85 };
            } else if (edit_type === "replace_background") {
              modelPath = "fal-ai/flux-pro/kontext";
              falInput = { prompt: instruction, image_url: current_image_url, strength: 0.9 };
            } else if (edit_type === "replace_person") {
              if (replacement_image_url) {
                modelPath = "fal-ai/hy-wu";
                falInput = { image_url: current_image_url, reference_image_url: replacement_image_url, task: "face_swap" };
              } else {
                modelPath = "fal-ai/flux-pro/kontext";
                falInput = { prompt: instruction, image_url: current_image_url, strength: 0.85 };
              }
            } else if (edit_type === "replace_object") {
              modelPath = "fal-ai/flux-pro/kontext";
              falInput = { prompt: instruction, image_url: current_image_url, strength: 0.8 };
            } else {
              throw new Error("Invalid edit type");
            }

            const runResp = await fetch(`https://fal.run/${modelPath}`, {
              method: "POST",
              headers: {
                "Authorization": `Key ${falApiKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify(falInput),
            });

            if (!runResp.ok) {
              console.error("Fal request failed:", await runResp.text());
              throw new Error("Fal API failed");
            }

            const falData = await runResp.json();
            const url = extractFalImageUrl(falData) || falData.image?.url || falData.image;
            if (!url) throw new Error("No image returned from Fal API");
            return { imageUrl: url, provider: "fal", modelUsed: modelPath };
          }
        });

        resultImageUrl = result.imageUrl;
        modelUsed = result.modelUsed;
        provider = result.provider;
      }
    }

    if (!resultImageUrl) throw new Error("No image returned from provider");

    // Upload to Supabase Storage
    let finalImageUrl = resultImageUrl;
    if (!cached) {
      let imageBytes: Uint8Array;
      if (resultImageUrl.startsWith("data:")) {
        const base64Data = resultImageUrl.replace(/^data:image\/\w+;base64,/, "");
        imageBytes = Uint8Array.from(atob(base64Data), (c) => c.charCodeAt(0));
      } else {
        const imageFetch = await fetch(resultImageUrl);
        imageBytes = new Uint8Array(await imageFetch.arrayBuffer());
      }

      const timestamp = Date.now();
      const fileName = `${user.id}/${session_id}/edit_${timestamp}.png`;

      const { error: uploadError } = await supabaseAdmin.storage
        .from("smart_editor")
        .upload(fileName, imageBytes, { contentType: "image/png" });
        
      // We can proceed even if it fails the upload and just use fal URL, but saving to storage is better.
      if (!uploadError) {
        const { data: signedData, error: signedError } = await supabaseAdmin.storage
          .from("smart_editor")
          .createSignedUrl(fileName, 60 * 60);

        if (!signedError && signedData?.signedUrl) {
          finalImageUrl = signedData.signedUrl;
        } else {
          const { data: publicUrlData } = supabaseAdmin.storage
            .from("smart_editor")
            .getPublicUrl(fileName);
          finalImageUrl = publicUrlData.publicUrl;
        }
      }

      await setCache(supabaseAdmin, cacheKey, "smart-editor-replace", inputHash, provider, modelUsed, finalImageUrl);
    }

    // Save to smart_editor_edits
    await supabaseAdmin.from('smart_editor_edits').insert({
        session_id, user_id, layer_id, edit_type, instruction,
        before_image_url: current_image_url,
        after_image_url: finalImageUrl,
        credits_charged: creditCost,
        api_cost_usd: apiCost
    });

    // Update session with user_id scoping to prevent IDOR
    const { data: session } = await supabaseAdmin.from('smart_editor_sessions')
        .select('credits_used')
        .eq('id', session_id)
        .eq('user_id', user.id)
        .single();

    if (!session) {
      return new Response(JSON.stringify({ error: "Session not found or forbidden" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    await supabaseAdmin.from('smart_editor_sessions')
        .update({
            current_image_url: finalImageUrl,
            credits_used: (session?.credits_used || 0) + creditCost
        })
        .eq('id', session_id)
        .eq('user_id', user.id);

    // Deduct credits via user_credits directly to avoid function invocation overhead and permission issues.
    if (creditCost > 0) {
        await supabaseAdmin.from('user_credits')
            .update({
                credits_remaining: creditsData.credits_remaining - creditCost,
                credits_used_total: (creditsData.credits_used_total || 0) + creditCost
            })
            .eq('user_id', user.id);
    }

    return new Response(
      JSON.stringify({ result_image_url: finalImageUrl, credits_remaining: creditsData.credits_remaining - creditCost }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e) {
    console.error(e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "Internal error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
