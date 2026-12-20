"""Resolve icons only for sites already in the PC's Web library."""


def browser_site_icon(query):
    import browser_icons
    import web_library
    host = (query.get("host") or [""])[0]
    return {"icon": browser_icons.lookup(host, web_library.load_bookmarks(DATA), web_library.load_history(GEN))}


pack_register("browser", get={"/api/browser-icon": browser_site_icon})
