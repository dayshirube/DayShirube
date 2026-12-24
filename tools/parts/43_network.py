# ---------- where this PC connects (Settings > Network. tools/net_policy.py) ----------

def net_quiet() -> bool:
    """True while this PC holds back the connections DayShirube makes by itself."""
    import net_policy
    return net_policy.quiet(ROOT)


def network_status() -> dict:
    import net_policy
    import packs
    return {"quiet": net_quiet(), "rows": net_policy.rows(APP, packs.enabled_packs(ROOT))}


def network_save(req) -> dict:
    import net_policy
    import settings
    with settings.WRITE_LOCK:
        net_policy.set_quiet(ROOT, req.get("quiet") if isinstance(req, dict) else None)
    return network_status()
