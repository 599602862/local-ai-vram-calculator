#!/usr/bin/env python3
"""Validate data.json for the Local AI VRAM & Quantization Calculator.

Checks JSON syntax, required fields, unique ids, cross-references from
presets, and that numeric values are in sane ranges. Exits non-zero and
prints every problem found if validation fails.

Usage: python3 validate_data.py [path/to/data.json]
"""
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

errors = []
warnings = []


def err(msg):
    errors.append(msg)


def warn(msg):
    warnings.append(msg)


def is_num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def check_list(data, key, min_count):
    items = data.get(key)
    if not isinstance(items, list):
        err(f"'{key}' must be a list")
        return []
    if len(items) < min_count:
        err(f"'{key}' must contain at least {min_count} entries, found {len(items)}")
    ids = [i.get("id") for i in items if isinstance(i, dict)]
    if len(ids) != len(items):
        err(f"every entry in '{key}' must be an object with an 'id'")
    dupes = {i for i in ids if ids.count(i) > 1}
    if dupes:
        err(f"duplicate ids in '{key}': {sorted(dupes)}")
    return items


def require_fields(item, fields, where):
    for f in fields:
        if f not in item or item[f] in (None, ""):
            err(f"{where}: missing required field '{f}'")


def check_url(value, where):
    if not isinstance(value, str) or urlparse(value).scheme not in ("http", "https"):
        err(f"{where}: must be an http(s) URL, got {value!r}")


def main():
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name("data.json")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        print(f"FAIL: {path} not found")
        return 1
    except json.JSONDecodeError as e:
        print(f"FAIL: {path} is not valid JSON: {e}")
        return 1

    # Top level
    updated = data.get("last_updated", "")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(updated)):
        err(f"'last_updated' must be YYYY-MM-DD, got {updated!r}")

    settings = data.get("settings", {})
    overhead = settings.get("base_overhead_gb")
    if not is_num(overhead) or not (0 <= overhead <= 4):
        err(f"settings.base_overhead_gb must be a number in [0, 4], got {overhead!r}")
    tight = settings.get("tight_threshold_ratio")
    if not is_num(tight) or not (0.5 <= tight < 1):
        err(f"settings.tight_threshold_ratio must be in [0.5, 1), got {tight!r}")

    links = data.get("affiliate_links", {})
    for key in ("cloud_gpu_url", "cloud_gpu_label", "hardware_upgrade_url", "hardware_upgrade_label"):
        if not links.get(key):
            err(f"affiliate_links.{key} is required")
    check_url(links.get("cloud_gpu_url"), "affiliate_links.cloud_gpu_url")
    check_url(links.get("hardware_upgrade_url"), "affiliate_links.hardware_upgrade_url")
    if "example.com" in str(links.get("cloud_gpu_url")) or "example.com" in str(links.get("hardware_upgrade_url")):
        warn("affiliate links still point at example.com placeholders — replace before monetizing")

    # GPUs
    gpus = check_list(data, "gpus", 25)
    for g in gpus:
        where = f"gpu '{g.get('id')}'"
        require_fields(g, ["id", "name", "vram_gb", "vendor"], where)
        if not is_num(g.get("vram_gb")) or not (2 <= g["vram_gb"] <= 1024):
            err(f"{where}: vram_gb must be in [2, 1024], got {g.get('vram_gb')!r}")
        ratio = g.get("usable_ratio", 1)
        if not is_num(ratio) or not (0.3 <= ratio <= 1):
            err(f"{where}: usable_ratio must be in [0.3, 1], got {ratio!r}")

    # LLM models
    llms = check_list(data, "llm_models", 18)
    for m in llms:
        where = f"llm_model '{m.get('id')}'"
        require_fields(m, ["id", "name", "family", "params_b", "kv_gb_per_1k_ctx"], where)
        if not is_num(m.get("params_b")) or not (0.1 <= m["params_b"] <= 2000):
            err(f"{where}: params_b must be in [0.1, 2000], got {m.get('params_b')!r}")
        if not is_num(m.get("kv_gb_per_1k_ctx")) or not (0 < m["kv_gb_per_1k_ctx"] <= 2):
            err(f"{where}: kv_gb_per_1k_ctx must be in (0, 2], got {m.get('kv_gb_per_1k_ctx')!r}")

    # Media models
    medias = check_list(data, "media_models", 10)
    for m in medias:
        where = f"media_model '{m.get('id')}'"
        require_fields(m, ["id", "name", "type", "params_b", "text_encoder_gb", "vae_buffer_gb"], where)
        if m.get("type") not in ("image", "video"):
            err(f"{where}: type must be 'image' or 'video', got {m.get('type')!r}")
        if not is_num(m.get("params_b")) or not (0.1 <= m["params_b"] <= 200):
            err(f"{where}: params_b must be in [0.1, 200], got {m.get('params_b')!r}")
        for f in ("text_encoder_gb", "vae_buffer_gb"):
            if not is_num(m.get(f)) or not (0 <= m[f] <= 64):
                err(f"{where}: {f} must be in [0, 64], got {m.get(f)!r}")
        resident = m.get("resident_ratio", 1)
        if not is_num(resident) or not (0.3 <= resident <= 1):
            err(f"{where}: resident_ratio must be in [0.3, 1], got {resident!r}")

    # Quantization / precision tables
    quants = check_list(data, "quantizations", 1)
    last_bpw = None
    for q in quants:
        require_fields(q, ["id", "label", "bpw"], f"quantization '{q.get('id')}'")
        if not is_num(q.get("bpw")) or not (1 <= q["bpw"] <= 32):
            err(f"quantization '{q.get('id')}': bpw must be in [1, 32], got {q.get('bpw')!r}")
        elif last_bpw is not None and q["bpw"] >= last_bpw:
            warn("quantizations should be ordered from highest to lowest bpw (used for 'drop one step' advice)")
        last_bpw = q.get("bpw")

    for k in check_list(data, "kv_cache_options", 1):
        require_fields(k, ["id", "label", "factor"], f"kv_cache_option '{k.get('id')}'")
        if not is_num(k.get("factor")) or not (0 < k["factor"] <= 1):
            err(f"kv_cache_option '{k.get('id')}': factor must be in (0, 1], got {k.get('factor')!r}")

    for p in check_list(data, "media_precisions", 1):
        require_fields(p, ["id", "label", "bytes_per_param"], f"media_precision '{p.get('id')}'")
        if not is_num(p.get("bytes_per_param")) or not (0.1 <= p["bytes_per_param"] <= 4):
            err(f"media_precision '{p.get('id')}': bytes_per_param must be in [0.1, 4], got {p.get('bytes_per_param')!r}")

    tiers = check_list(data, "workload_tiers", 1)
    for t in tiers:
        require_fields(t, ["id", "label", "type", "buffer_scale"], f"workload_tier '{t.get('id')}'")
        if t.get("type") not in ("image", "video"):
            err(f"workload_tier '{t.get('id')}': type must be 'image' or 'video'")
        if not is_num(t.get("buffer_scale")) or not (0 < t["buffer_scale"] <= 20):
            err(f"workload_tier '{t.get('id')}': buffer_scale must be in (0, 20], got {t.get('buffer_scale')!r}")
    for type_ in ("image", "video"):
        if not any(t.get("type") == type_ for t in tiers):
            err(f"workload_tiers needs at least one '{type_}' tier")

    # Presets must reference real ids
    gpu_ids = {g["id"] for g in gpus}
    llm_ids = {m["id"] for m in llms}
    media_ids = {m["id"] for m in medias}
    quant_ids = {q["id"] for q in quants}
    tier_ids = {t["id"] for t in tiers}
    for preset in data.get("presets", []):
        where = f"preset '{preset.get('id')}'"
        require_fields(preset, ["id", "label", "mode"], where)
        if preset.get("gpu_id") and preset["gpu_id"] not in gpu_ids:
            err(f"{where}: unknown gpu_id {preset['gpu_id']!r}")
        if preset.get("mode") == "llm":
            if preset.get("model_id") not in llm_ids:
                err(f"{where}: unknown llm model_id {preset.get('model_id')!r}")
            if preset.get("quant_id") not in quant_ids:
                err(f"{where}: unknown quant_id {preset.get('quant_id')!r}")
        elif preset.get("mode") == "media":
            if preset.get("model_id") not in media_ids:
                err(f"{where}: unknown media model_id {preset.get('model_id')!r}")
            if preset.get("tier_id") not in tier_ids:
                err(f"{where}: unknown tier_id {preset.get('tier_id')!r}")
        else:
            err(f"{where}: mode must be 'llm' or 'media'")

    for w in warnings:
        print(f"WARN: {w}")
    if errors:
        print(f"FAIL: {len(errors)} problem(s) in {path}:")
        for e in errors:
            print(f"  - {e}")
        return 1
    print(f"OK: {path} is valid "
          f"({len(gpus)} GPUs, {len(llms)} LLM models, {len(medias)} media models, "
          f"last_updated={updated})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
