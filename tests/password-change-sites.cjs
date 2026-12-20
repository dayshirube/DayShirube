// Standalone URL selection check. No browser, stored accounts or network.
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = readFileSync(path.resolve(__dirname, "../packs/passwords/change-sites.js"), "utf8");
const resolve = vm.runInNewContext(source + "\npasswordChangePage", {URL});
for (const [hosts, destination] of [
  ["accounts.google.com google.com www.google.com mail.google.com gmail.com myaccount.google.com", "https://myaccount.google.com/intro/signinoptions/password"],
  ["login.live.com account.live.com account.microsoft.com outlook.live.com", "https://account.live.com/password/Change"],
  ["github.com www.github.com", "https://github.com/settings/security"],
  ["x.com www.x.com twitter.com www.twitter.com", "https://x.com/settings/password"],
  ["netflix.com www.netflix.com", "https://netflix.com/password"],
  ["spotify.com www.spotify.com accounts.spotify.com open.spotify.com", "https://www.spotify.com/account/login-methods-v2/password/"],
]) {
  for (const host of hosts.split(" ")) {
    assert.equal(resolve("https://" + host.toUpperCase() + ":443/demo?next=elsewhere#ignored").href, destination);
    for (const login of ["http://" + host, "https://" + host + ":8443", "https://test." + host,
      "https://" + host + ".example", "https://demo@" + host, "https://" + host + "@elsewhere.example"]) {
      assert.equal(resolve(login),null,login);
    }
  }
}
for (const login of ["", null, "github.com", "https://example.test/github.com", "https://login.microsoftonline.com",
  "https://sites.google.com", "https://github.com.", "javascript:void(0)"]) assert.equal(resolve(login),null);
console.log("Password change destinations passed: 6 services, exact hosts, rejected lookalikes and unsafe links");
