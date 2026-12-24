"""PC-only site icons, weather and web research."""


def browser_site_icon(query):
    import browser_icons
    import web_library
    host = (query.get("host") or [""])[0]
    return {"icon": browser_icons.lookup(host, web_library.load_bookmarks(DATA), web_library.load_history(GEN))}


def browser_weather_observation(query):
    import browser_weather
    station = (query.get("station") or [""])[0]
    if query.get("forecast") == ["week"]:
        return browser_weather.forecast(station)
    if net_quiet():
        return {}
    return {k: v for k, v in browser_weather.lookup(station).items() if k != "point"}


def browser_research_action(req):
    import browser_research
    if req.get("action") == "pdf":
        return browser_research.report_pdf(req.get("blocks"), _write_doc_pdf)
    return browser_research.handle(req, _spare_bin)


pack_register("browser", get={"/api/browser-icon": browser_site_icon,
                              "/api/browser-weather": browser_weather_observation},
              post={"/api/browser-research": browser_research_action})
