"""Cloud operations pack: read-only Azure snapshots for its screens, and `tasks.py cloud` for the AI."""


def cloud_costs_collector():
    import importlib.util
    name = "cloud_costs_collector"
    if name not in sys.modules:
        folder = APP / "packs" / "cloud-costs" / "collector"
        spec = importlib.util.spec_from_file_location(name, folder / "__init__.py", submodule_search_locations=[str(folder)])
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        try:
            spec.loader.exec_module(module)
        except BaseException:
            sys.modules.pop(name, None)
            raise
    return sys.modules[name]


def cloud_costs_read(query) -> dict:
    """A GET, because a POST hook holds the save lock and one Azure read can take a minute."""
    import packs
    first = lambda key: (query.get(key) or [""])[0]
    tool = cloud_costs_collector()
    action, scope = first("action"), first("scope")
    now = dt.datetime.now(tool.costs.JST)
    try:
        data = packs.store(ROOT, "cloud-costs") or {}
        if action == "check":
            return tool.costs.check(ROOT, data, now)
        if action == "operations":
            return tool.operations.snapshot(ROOT, data, scope, now)
        if action == "errors":
            return tool.errors.snapshot(ROOT, data, scope, now)
        if action == "resources":
            return tool.costs.resources(ROOT, data, scope, first("month"), now, annual=first("annual") == "1")
        return {"state": "invalid"}
    except Exception as exc:
        # Never send command output, account details or a provider response to the screen.
        return {"state": tool.common.state_of(exc)}


def cloud_costs_cli(argv) -> int:
    """tasks.py cloud subscriptions | groups <subscription-id> | check | operations <env> | errors <env>"""
    import importlib
    action, rest = (argv[2] if len(argv) > 2 else ""), argv[3:]
    tool = cloud_costs_collector()
    try:
        if action == "subscriptions":
            result = importlib.import_module(tool.__name__ + ".discover").subscriptions()
        elif action == "groups" and rest:
            result = importlib.import_module(tool.__name__ + ".discover").groups(rest[0])
        elif action in ("check", "operations", "errors") and (rest or action == "check"):
            result = cloud_costs_read({"action": [action], "scope": rest[:1]})
        else:
            print(cloud_costs_cli.__doc__)
            return 0 if action in ("", "-h", "--help") else 2
    except Exception as exc:
        result = {"state": tool.common.state_of(exc)}
    print(json.dumps(result, ensure_ascii=False, indent=1))
    return 1 if result.get("state") in ("auth", "cli", "failed", "request") else 0


pack_register("cloud-costs", get={"/api/cloud-costs": cloud_costs_read}, cli={"cloud": cloud_costs_cli})
