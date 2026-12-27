"use strict";
/* Local AI VRAM & Quantization Calculator
   All data (GPUs, models, quantization params, affiliate links) lives in
   data.json and is loaded with fetch('./data.json'). Update that file only. */

const CTX_STEPS_K = [4, 8, 16, 32, 64, 128];
const $ = (id) => document.getElementById(id);
const fmt = (n) => (Math.round(n * 10) / 10).toFixed(1);

let DATA = null;
let mode = "llm"; // "llm" | "media"

function fillSelect(el, items, valueFn, labelFn) {
  el.innerHTML = "";
  for (const item of items) {
    const opt = document.createElement("option");
    opt.value = valueFn(item);
    opt.textContent = labelFn(item);
    el.appendChild(opt);
  }
}
const byId = (list, id) => list.find((x) => x.id === id);

function selectedGpu() { return byId(DATA.gpus, $("gpu-select").value); }

function capacityGb() {
  const manual = parseFloat($("vram-input").value);
  const perGpu = Number.isFinite(manual) && manual > 0 ? manual : 0;
  const gpu = selectedGpu();
  const usable = gpu && $("gpu-select").value !== "custom" ? (gpu.usable_ratio || 1) : 1;
  const count = mode === "llm" ? parseInt($("gpu-count").value, 10) || 1 : 1;
  return { total: perGpu * usable * count, perGpu, usable, count };
}

function calcLlm() {
  const model = byId(DATA.llm_models, $("llm-model").value);
  const quant = byId(DATA.quantizations, $("llm-quant").value);
  const kv = byId(DATA.kv_cache_options, $("kv-select").value);
  const ctxK = CTX_STEPS_K[parseInt($("ctx-slider").value, 10)] || 8;
  const weights = model.params_b * quant.bpw / 8;
  const kvCache = model.kv_gb_per_1k_ctx * ctxK * kv.factor;
  const overhead = DATA.settings.base_overhead_gb;
  return {
    model, quant, kv, ctxK,
    parts: [
      ["Model weights (" + quant.label + ")", weights],
      ["KV cache (" + ctxK + "K ctx, " + kv.label.split(" ")[0] + ")", kvCache],
      ["System & driver overhead", overhead],
    ],
    total: weights + kvCache + overhead,
  };
}

function calcMedia() {
  const model = byId(DATA.media_models, $("media-model").value);
  const precision = byId(DATA.media_precisions, $("media-precision").value);
  const tier = byId(DATA.workload_tiers, $("media-tier").value);
  const offload = $("offload-toggle").checked;
  // ComfyUI streams/offloads transformer blocks for large DiT models, so
  // peak resident weights can be below the full checkpoint size.
  const resident = model.resident_ratio || 1;
  const weights = model.params_b * precision.bytes_per_param * resident;
  // Text encoder scales with precision too, but never below its FP8 size
  // in most ComfyUI setups; offload removes it from VRAM entirely.
  const teScale = Math.max(precision.bytes_per_param / 2, 0.5);
  const textEncoder = offload ? 0 : model.text_encoder_gb * teScale;
  const buffer = model.vae_buffer_gb * tier.buffer_scale;
  const overhead = DATA.settings.base_overhead_gb;
  return {
    model, precision, tier, offload,
    parts: [
      ["Model weights (" + precision.label + (resident < 1 ? ", streamed" : "") + ")", weights],
      ["Text encoder / CLIP" + (offload ? " (offloaded to RAM)" : ""), textEncoder],
      ["VAE & latent buffer (" + tier.label + ")", buffer],
      ["System & driver overhead", overhead],
    ],
    total: weights + textEncoder + buffer + overhead,
  };
}

function lowerQuantSuggestion() {
  if (mode === "llm") {
    const idx = DATA.quantizations.findIndex((q) => q.id === $("llm-quant").value);
    const next = DATA.quantizations[idx + 1];
    const tips = [];
    if (next) tips.push("drop quantization to " + next.label);
    if ($("kv-select").value === "fp16") tips.push("enable Q8 KV cache");
    const ctxIdx = parseInt($("ctx-slider").value, 10);
    if (ctxIdx > 0) tips.push("reduce context to " + CTX_STEPS_K[ctxIdx - 1] + "K");
    return tips;
  }
  const tips = [];
  if (!$("offload-toggle").checked) tips.push("enable Text Encoder / CLIP CPU offload");
  const idx = DATA.media_precisions.findIndex((p) => p.id === $("media-precision").value);
  const next = DATA.media_precisions[idx + 1];
  if (next) tips.push("switch weights to " + next.label);
  tips.push("lower the resolution / frame count");
  return tips;
}

function render() {
  if (!DATA) return;
  const cap = capacityGb();
  const r = mode === "llm" ? calcLlm() : calcMedia();
  const ratio = cap.total > 0 ? r.total / cap.total : Infinity;
  const tight = DATA.settings.tight_threshold_ratio || 0.85;

  $("result-total").textContent = fmt(r.total) + " GB";
  $("result-capacity").textContent =
    "of " + fmt(cap.total) + " GB usable" +
    (cap.count > 1 ? " (" + cap.count + " × " + fmt(cap.perGpu) + " GB)" : "") +
    (cap.usable < 1 ? " (unified memory, ~" + Math.round(cap.usable * 100) + "% counted)" : "");
  const bar = $("result-bar");
  bar.style.width = Math.min(ratio * 100, 100) + "%";
  $("result-bar-wrap").setAttribute("aria-valuenow", String(Math.min(Math.round(ratio * 100), 100)));

  const verdict = $("result-verdict");
  const affiliate = $("affiliate-box");
  let cls, html;
  if (ratio <= tight) {
    bar.className = "h-full bg-green-500 transition-all duration-300";
    cls = "border-green-500/50 bg-green-500/10 text-green-200";
    html = "<strong>Fits comfortably.</strong> About " + fmt(cap.total - r.total) +
      " GB of headroom (" + Math.round(ratio * 100) + "% used) — this should run smoothly" +
      (mode === "llm" ? ", with room for a longer context or a higher quantization." : ", with room for LoRAs or a higher resolution.");
    affiliate.classList.add("hidden");
  } else if (ratio <= 1) {
    bar.className = "h-full bg-yellow-400 transition-all duration-300";
    cls = "border-yellow-400/50 bg-yellow-400/10 text-yellow-100";
    const tips = lowerQuantSuggestion();
    html = "<strong>Tight fit — " + Math.round(ratio * 100) + "% of VRAM.</strong> It may load, but fragmentation, a browser, or a bigger batch can trigger out-of-memory errors." +
      (tips.length ? " Safer options: " + tips.join("; ") + "." : "");
    affiliate.classList.remove("hidden");
    $("affiliate-pitch").textContent = "Want to run it without compromises? Rent a bigger GPU by the hour on Vast.ai (24GB RTX 3090/4090s often go for ~$0.25–$0.40/hr) and test the full-precision version before deciding on a hardware upgrade.";
  } else {
    bar.className = "h-full bg-red-500 transition-all duration-300";
    cls = "border-red-500/60 bg-red-500/10 text-red-100";
    const tips = lowerQuantSuggestion();
    html = "<strong>Out of VRAM — short by " + fmt(r.total - cap.total) + " GB.</strong> This configuration needs " +
      fmt(r.total) + " GB but only " + fmt(cap.total) + " GB is usable." +
      (tips.length ? " Try: " + tips.join("; ") + " — or run it on a bigger GPU:" : " Run it on a bigger GPU:");
    affiliate.classList.remove("hidden");
    const need = r.total;
    const rentTier = need <= 24 ? "a 24GB RTX 3090/4090" : need <= 48 ? "a 48GB RTX 6000 Ada / A6000" : "an 80GB A100/H100";
    const rentPrice = need <= 24 ? "~$0.25–$0.40/hr" : need <= 48 ? "~$0.60–$1.00/hr" : "~$1.50–$2.50/hr";
    const upgradeCost = cap.total <= 12 ? "$600+" : cap.total <= 16 ? "$900+" : "$1,500+";
    $("affiliate-pitch").textContent = "You are short by " + fmt(r.total - cap.total) + " GB VRAM. Instead of spending " + upgradeCost + " upgrading your GPU right now, rent " + rentTier + " on Vast.ai for " + rentPrice + " to test this model immediately — pay only for the hours you use.";
  }
  verdict.className = "mt-4 rounded-xl border p-3 text-sm " + cls;
  verdict.innerHTML = html;

  $("result-breakdown").innerHTML = r.parts.map(([label, gb]) =>
    '<div class="flex items-center gap-2">' +
      '<span class="flex-1 text-slate-300">' + label + "</span>" +
      '<span class="w-24 h-2 rounded bg-ink overflow-hidden"><span class="block h-full bg-slate-400" style="width:' +
        (r.total > 0 ? Math.max(gb / r.total * 100, gb > 0 ? 2 : 0) : 0) + '%"></span></span>' +
      '<span class="font-mono w-16 text-right">' + fmt(gb) + " GB</span></div>"
  ).join("");

  // Notes
  const gpu = selectedGpu();
  $("gpu-note").textContent = gpu ? (gpu.note || "") : "";
  if (mode === "llm") {
    $("ctx-label").textContent = r.ctxK + "K";
    $("llm-note").textContent = [r.model.note, r.quant.note ? r.quant.label + ": " + r.quant.note + "." : ""].filter(Boolean).join(" ");
  } else {
    $("media-note").textContent = r.model.note || "";
  }
  updateUrl(false);
}

function setMode(next) {
  mode = next;
  const llm = mode === "llm";
  $("panel-llm").classList.toggle("hidden", !llm);
  $("panel-media").classList.toggle("hidden", llm);
  for (const [id, active] of [["tab-llm", llm], ["tab-media", !llm]]) {
    const btn = $(id);
    btn.setAttribute("aria-selected", String(active));
    btn.className = "tab-btn rounded-lg font-semibold " + (active ? "bg-accent text-ink" : "text-slate-300");
  }
  render();
}

function refreshTiers(keepId) {
  const model = byId(DATA.media_models, $("media-model").value);
  const tiers = DATA.workload_tiers.filter((t) => t.type === model.type);
  fillSelect($("media-tier"), tiers, (t) => t.id, (t) => t.label);
  if (keepId && tiers.some((t) => t.id === keepId)) $("media-tier").value = keepId;
  else {
    const preferred = model.type === "video" ? "vid-720p-81" : "img-1024";
    if (tiers.some((t) => t.id === preferred)) $("media-tier").value = preferred;
  }
}

function applyState(s) {
  if (s.gpu && (byId(DATA.gpus, s.gpu) || s.gpu === "custom")) $("gpu-select").value = s.gpu;
  if (s.vram) $("vram-input").value = s.vram;
  else if (s.gpu && byId(DATA.gpus, s.gpu)) $("vram-input").value = byId(DATA.gpus, s.gpu).vram_gb;
  if (s.count) $("gpu-count").value = s.count;
  if (s.model && byId(DATA.llm_models, s.model)) $("llm-model").value = s.model;
  if (s.quant && byId(DATA.quantizations, s.quant)) $("llm-quant").value = s.quant;
  if (s.kv && byId(DATA.kv_cache_options, s.kv)) $("kv-select").value = s.kv;
  if (s.ctx) {
    const idx = CTX_STEPS_K.indexOf(parseInt(s.ctx, 10));
    if (idx >= 0) $("ctx-slider").value = idx;
  }
  if (s.mmodel && byId(DATA.media_models, s.mmodel)) $("media-model").value = s.mmodel;
  if (s.precision && byId(DATA.media_precisions, s.precision)) $("media-precision").value = s.precision;
  refreshTiers(s.tier);
  if (s.offload !== undefined) $("offload-toggle").checked = s.offload === "1" || s.offload === true;
  setMode(s.mode === "media" ? "media" : "llm");
}

function currentParams() {
  const p = new URLSearchParams();
  p.set("mode", mode);
  p.set("gpu", $("gpu-select").value);
  p.set("vram", $("vram-input").value);
  if (mode === "llm") {
    p.set("count", $("gpu-count").value);
    p.set("model", $("llm-model").value);
    p.set("quant", $("llm-quant").value);
    p.set("ctx", CTX_STEPS_K[parseInt($("ctx-slider").value, 10)]);
    p.set("kv", $("kv-select").value);
  } else {
    p.set("mmodel", $("media-model").value);
    p.set("precision", $("media-precision").value);
    p.set("tier", $("media-tier").value);
    p.set("offload", $("offload-toggle").checked ? "1" : "0");
  }
  return p;
}

function updateUrl(push) {
  const url = location.pathname + "?" + currentParams().toString();
  if (push) history.pushState(null, "", url);
  else history.replaceState(null, "", url);
}

async function copyShareLink() {
  updateUrl(true);
  const link = location.href;
  const status = $("copy-status");
  try {
    await navigator.clipboard.writeText(link);
    status.textContent = "Link copied — paste it anywhere.";
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = link;
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (_) { ok = false; }
    ta.remove();
    status.textContent = ok ? "Link copied — paste it anywhere." : "Copy failed; the URL in your address bar is the share link.";
  }
}

function applyPreset(preset) {
  applyState({
    mode: preset.mode,
    gpu: preset.gpu_id,
    vram: preset.vram_gb,
    count: preset.gpu_count || 1,
    model: preset.mode === "llm" ? preset.model_id : undefined,
    quant: preset.quant_id,
    ctx: preset.ctx_k,
    kv: preset.kv_id,
    mmodel: preset.mode === "media" ? preset.model_id : undefined,
    precision: preset.precision_id,
    tier: preset.tier_id,
    offload: preset.offload,
  });
}

async function init() {
  let res;
  try {
    res = await fetch("./data.json");
    if (!res.ok) throw new Error("HTTP " + res.status);
    DATA = await res.json();
  } catch (e) {
    $("load-error").classList.remove("hidden");
    $("result-verdict").textContent = "Data failed to load.";
    return;
  }

  $("last-updated").textContent = DATA.last_updated;
  const links = DATA.affiliate_links || {};
  const cloud = $("affiliate-cloud"), hw = $("affiliate-hardware");
  cloud.href = links.cloud_gpu_url || "#";
  cloud.textContent = links.cloud_gpu_label || "Rent a cloud GPU";
  hw.href = links.hardware_upgrade_url || "#";
  hw.textContent = links.hardware_upgrade_label || "Compare high-VRAM GPUs";

  fillSelect($("gpu-select"),
    [...DATA.gpus, { id: "custom", name: "Custom / manual VRAM…" }],
    (g) => g.id, (g) => g.name);
  fillSelect($("llm-model"), DATA.llm_models, (m) => m.id,
    (m) => m.name + " (" + m.params_b + "B)");
  fillSelect($("llm-quant"), DATA.quantizations, (q) => q.id,
    (q) => q.label + " — " + q.bpw + " bpw");
  fillSelect($("kv-select"), DATA.kv_cache_options, (k) => k.id, (k) => k.label);
  fillSelect($("media-model"), DATA.media_models, (m) => m.id,
    (m) => m.name + " (" + m.params_b + "B, " + m.type + ")");
  fillSelect($("media-precision"), DATA.media_precisions, (p) => p.id, (p) => p.label);

  const presetWrap = $("presets");
  for (const preset of DATA.presets || []) {
    const btn = document.createElement("button");
    btn.className = "preset-btn px-3 rounded-full border border-line bg-card text-sm font-medium hover:border-accent hover:text-white";
    btn.textContent = preset.label;
    btn.addEventListener("click", () => applyPreset(preset));
    presetWrap.appendChild(btn);
  }

  // Sensible defaults, then URL params override (share links).
  $("gpu-select").value = "rtx-4070-12";
  $("vram-input").value = 12;
  $("llm-model").value = "qwen3-14b";
  $("llm-quant").value = "q4_k_m";
  $("kv-select").value = "fp16";
  $("media-model").value = "flux1-dev";
  $("media-precision").value = "fp8";
  $("offload-toggle").checked = true;
  refreshTiers();

  $("tab-llm").addEventListener("click", () => setMode("llm"));
  $("tab-media").addEventListener("click", () => setMode("media"));
  $("gpu-select").addEventListener("change", () => {
    const gpu = selectedGpu();
    if (gpu) $("vram-input").value = gpu.vram_gb;
    render();
  });
  $("vram-input").addEventListener("input", () => {
    const gpu = selectedGpu();
    if (gpu && parseFloat($("vram-input").value) !== gpu.vram_gb) $("gpu-select").value = "custom";
    render();
  });
  $("media-model").addEventListener("change", () => { refreshTiers(); render(); });
  for (const id of ["gpu-count", "llm-model", "llm-quant", "kv-select", "ctx-slider",
                    "media-precision", "media-tier", "offload-toggle"]) {
    $(id).addEventListener("input", render);
    $(id).addEventListener("change", render);
  }
  $("copy-link").addEventListener("click", copyShareLink);

  const params = Object.fromEntries(new URLSearchParams(location.search));
  if (Object.keys(params).length) applyState(params);
  else render();
}

document.addEventListener("DOMContentLoaded", init);
