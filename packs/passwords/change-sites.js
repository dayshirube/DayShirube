/* Fixed destinations from the services' own password help pages (docs/passwords-chrome.md).
   Never derive a destination path or query string from a saved login. */
"use strict";
const passwordChangePage = (() => {
  const pages = new Map();
  function register(hosts, href) {
    for (const host of hosts) pages.set(host, href);
  }
  register(["accounts.google.com", "myaccount.google.com", "google.com", "www.google.com", "mail.google.com", "gmail.com"],
    "https://myaccount.google.com/intro/signinoptions/password");
  register(["login.live.com", "account.live.com", "account.microsoft.com", "outlook.live.com"],
    "https://account.live.com/password/Change");
  register(["github.com", "www.github.com"], "https://github.com/settings/security");
  register(["x.com", "www.x.com", "twitter.com", "www.twitter.com"], "https://x.com/settings/password");
  register(["netflix.com", "www.netflix.com"], "https://netflix.com/password");
  register(["spotify.com", "www.spotify.com", "accounts.spotify.com", "open.spotify.com"],
    "https://www.spotify.com/account/login-methods-v2/password/");

  return login => {
    let url;
    try { url = new URL(login); } catch { return null; }
    if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
    const href = pages.get(url.hostname);
    return href ? new URL(href) : null;
  };
})();
