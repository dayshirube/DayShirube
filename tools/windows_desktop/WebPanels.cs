using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Map = System.Collections.Generic.Dictionary<string, object>;

internal sealed partial class DayShirube
{
    // Only the workspace's top document has a bridge. Site tabs have their own
    // InPrivate profile, no host objects and no web messages in either direction.
    private readonly Dictionary<string, SiteTab> sites = new Dictionary<string, SiteTab>();
    private readonly JavaScriptSerializer webJson = new JavaScriptSerializer();
    private int workspacePort;
    private SiteTab front;
    private string assistScript;

    private sealed class SiteTab
    {
        public readonly WebView2 Page = new WebView2 { Visible = false, Size = new Size(1000, 720) };
        public bool Loading = true, Ready;
        public ulong Navigation;
        public string Pending, FillAddress, FillTicket;
        public DateTime FillUntil;
    }

    private bool WorkspacePage(string address)
    {
        Uri url;
        return TryLocalUrl(address, out url) && url.Port == workspacePort && url.AbsolutePath == "/";
    }

    private async Task EnableWebPanels(CoreWebView2Environment environment, CoreWebView2 browser, int portNumber)
    {
        workspacePort = portNumber;
        Microsoft.Win32.SystemEvents.SessionSwitch += SessionChanged;
        Microsoft.Win32.SystemEvents.PowerModeChanged += PowerChanged;
        using (var reader = new StreamReader(typeof(DayShirube).Assembly.GetManifestResourceStream("WebAssist.js")))
            assistScript = reader.ReadToEnd();
        browser.Settings.IsWebMessageEnabled = true;
        await browser.AddScriptToExecuteOnDocumentCreatedAsync(
            "if (window===top && location.origin==='http://localhost:" + workspacePort + "' && location.pathname==='/') {" +
            "window.dayShirubeWeb={postMessage:m=>chrome.webview.postMessage(m)};" +
            "chrome.webview.addEventListener('message',({data})=>window.DayShirubeHost?.[data.name]?.(...data.args));}");
        browser.NavigationStarting += (s, e) => { if (!e.Cancel) { vaultGeneration++; CloseSites(new string[0]); } };
        browser.WebMessageReceived += async (s, e) =>
        {
            if (!WorkspacePage(e.Source) || !WorkspacePage(browser.Source)) return;
            try { await WebRequest(environment, webJson.Deserialize<Map>(e.WebMessageAsJson)); }
            catch (Exception ex) { System.Diagnostics.Debug.WriteLine(ex.GetType().Name); }
        };
    }

    private void SendWeb(string name, params object[] args)
    {
        if (closing || view.IsDisposed || !WorkspacePage(view.CoreWebView2.Source)) return;
        view.CoreWebView2.PostWebMessageAsJson(webJson.Serialize(new { name, args }));
    }

    private void CloseSites(IEnumerable<string> keep)
    {
        var live = new HashSet<string>(keep);
        foreach (var id in sites.Keys.Where(k => !live.Contains(k)).ToArray())
        {
            var tab = sites[id];
            if (front == tab) front = null;
            sites.Remove(id);
            tab.Page.Dispose();
        }
    }

    private bool SiteUrl(string address, out Uri uri)
    {
        return Uri.TryCreate(address, UriKind.Absolute, out uri) && uri.UserInfo.Length == 0 &&
            (uri.Scheme == "https" || uri.Scheme == "http") && !(uri.IsLoopback && uri.Port == workspacePort);
    }

    private void ReportSite(string id, SiteTab tab)
    {
        if (tab.Page.IsDisposed || !tab.Ready) return;
        var core = tab.Page.CoreWebView2;
        Uri uri;
        if (!SiteUrl(core.Source, out uri)) return;
        SendWeb("webEvent", new { id, url = core.Source, title = core.DocumentTitle, loading = tab.Loading,
                                  canBack = core.CanGoBack, canForward = core.CanGoForward });
    }

    private async Task OpenSite(CoreWebView2Environment environment, string id, SiteTab tab)
    {
        var options = environment.CreateCoreWebView2ControllerOptions();
        options.ProfileName = "WebPanels";
        options.IsInPrivateModeEnabled = true;
        await tab.Page.EnsureCoreWebView2Async(environment, options);
        if (tab.Page.IsDisposed) return;
        var core = tab.Page.CoreWebView2;
        core.Settings.IsWebMessageEnabled = false;
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
        core.PermissionRequested += (s, e) => e.State = CoreWebView2PermissionState.Deny;
        core.LaunchingExternalUriScheme += (s, e) => e.Cancel = true;
        core.DownloadStarting += (s, e) => e.Cancel = true;
        core.NewWindowRequested += (s, e) =>
        {
            e.Handled = true;
            Uri url;
            if (e.IsUserInitiated && front == tab && SiteUrl(e.Uri, out url)) SendWeb("webOpen", e.Uri);
        };
        core.NavigationStarting += (s, e) =>
        {
            Uri url;
            if (!SiteUrl(e.Uri, out url)) { e.Cancel = true; return; }
            tab.FillTicket = null;
            tab.Navigation = e.NavigationId;
            tab.Loading = true;
            ReportSite(id, tab);
        };
        core.NavigationCompleted += (s, e) =>
        {
            if (tab.Navigation != e.NavigationId) return;
            tab.Loading = false;
            ReportSite(id, tab);
        };
        core.SourceChanged += (s, e) => ReportSite(id, tab);
        core.DocumentTitleChanged += (s, e) => ReportSite(id, tab);
        core.HistoryChanged += (s, e) => ReportSite(id, tab);
        tab.Ready = true;
        core.Navigate(tab.Pending);
    }

    private void ShowSite(SiteTab tab, Map request)
    {
        var r = (Map)request["rect"];
        double scale = Convert.ToDouble(request["scale"]);
        Func<string, int> px = key => Convert.ToInt32(Convert.ToDouble(r[key]) * scale);
        var box = new Rectangle(view.Left + px("x"), view.Top + px("y"), px("w"), px("h"));
        if (front != null && front != tab) front.Page.Hide();
        front = tab;
        tab.Page.Bounds = Rectangle.Intersect(box, view.Bounds);
        tab.Page.BringToFront();
        tab.Page.Show();
    }

    // A named, isolated main-frame world keeps the latest element references
    // between look and fill. Page scripts cannot inspect or replace the snapshot.
    private async Task<object> EvaluateSite(SiteTab tab, string expression)
    {
        var core = tab.Page.CoreWebView2;
        var tree = webJson.Deserialize<Map>(await core.CallDevToolsProtocolMethodAsync("Page.getFrameTree", "{}"));
        var frame = (Map)((Map)tree["frameTree"])["frame"];
        var world = webJson.Deserialize<Map>(await core.CallDevToolsProtocolMethodAsync("Page.createIsolatedWorld",
            webJson.Serialize(new { frameId = frame["id"], worldName = "DayShirubeWebAssist" })));
        var answer = webJson.Deserialize<Map>(await core.CallDevToolsProtocolMethodAsync("Runtime.evaluate",
            webJson.Serialize(new { expression, contextId = world["executionContextId"], returnByValue = true })));
        return ((Map)answer["result"])["value"];
    }

    private async Task<object> AssistSite(SiteTab tab, Map request)
    {
        bool behind = (bool)request["background"] && (string)request["action"] != "web-review";
        Func<bool> available = () => tab != null && tab.Ready && !tab.Page.IsDisposed && !tab.Loading &&
            (behind || (front == tab && tab.Page.Visible && WindowState != System.Windows.Forms.FormWindowState.Minimized));
        Uri uri;
        if (!available() || !SiteUrl(tab.Page.CoreWebView2.Source, out uri) || uri.Scheme != "https" ||
            !uri.IsDefaultPort || "https://" + uri.Host != (string)request["origin"])
            return new { error = "The approved site must be loaded. Check the tab and login." };
        var navigation = tab.Navigation;
        string address = tab.Page.CoreWebView2.Source;
        try
        {
            var result = await EvaluateSite(tab, "(request=>{if(location.href!==" + webJson.Serialize(address) +
                ") return {error:'Page changed.'};" + assistScript + "})(" + webJson.Serialize(request) + ")");
            if (available() && tab.Navigation == navigation && tab.Page.CoreWebView2.Source == address) return result;
        }
        catch (Exception) { /* Navigation can discard the execution context. */ }
        return new { error = "Page changed or did not respond. Check the tab before retrying." };
    }

    private async Task WebRequest(CoreWebView2Environment environment, Map m)
    {
        string op = (string)m["op"];
        if (op.StartsWith("vault", StringComparison.Ordinal)) { await VaultRequest(op, m); return; }
        if (op == "copySecret") { await CopyForOneMinute((string)m["text"]); return; }
        if (op == "sync") { CloseSites(((System.Collections.IEnumerable)m["ids"]).Cast<string>()); return; }
        if (op == "hide") { if (front != null) front.Page.Hide(); front = null; return; }
        if (op == "webAssistInfo")
        {
            SendWeb("webAssistResult", new { key = m["key"], result = new { background = true } });
            return;
        }
        string id = (string)m["id"];
        SiteTab tab;
        sites.TryGetValue(id, out tab);
        if (op == "pageHost" || op == "fillWith") { await PasswordRequest(op, tab, m); return; }
        if (op == "webAssist")
        {
            var result = await AssistSite(tab, m);
            SendWeb("webAssistResult", new { key = m["key"], result });
            return;
        }
        if (op == "show" || op == "webAssistLoad")
        {
            Uri uri;
            if (!SiteUrl((string)m["url"], out uri) || (op == "webAssistLoad" && uri.Scheme != "https")) return;
            bool fresh = tab == null;
            if (fresh)
            {
                tab = sites[id] = new SiteTab();
                Controls.Add(tab.Page);
            }
            if (op == "show") ShowSite(tab, m);
            if (fresh || op == "webAssistLoad" || (bool)m["nav"])
            {
                tab.Pending = uri.AbsoluteUri;
                tab.Loading = true;
                if (fresh)
                {
                    try { await OpenSite(environment, id, tab); }
                    catch
                    {
                        SiteTab current;
                        if (sites.TryGetValue(id, out current) && current == tab)
                        {
                            sites.Remove(id);
                            if (front == tab) front = null;
                            tab.Page.Dispose();
                            SendWeb("webEvent", new { id, loading = false, title = T("読み込みに失敗しました", "Page failed to load") });
                        }
                    }
                }
                else if (tab.Ready) tab.Page.CoreWebView2.Navigate(tab.Pending);
            }
            return;
        }
        if (tab == null || tab != front || !tab.Ready) return;
        var core = tab.Page.CoreWebView2;
        if (op == "back" && core.CanGoBack) core.GoBack();
        if (op == "forward" && core.CanGoForward) core.GoForward();
        if (op == "reload") core.Reload();
        if (op == "find")
        {
            string q = (string)m["q"];
            var found = await EvaluateSite(tab, q.Length == 0 ? "(getSelection().removeAllRanges(),false)" :
                "window.find(" + webJson.Serialize(q) + ",false," + webJson.Serialize(m["back"]) + ",true)");
            if (front == tab) SendWeb("webFound", new { id, found });
        }
        if (op == "extract")
        {
            string url = core.Source;
            var result = await EvaluateSite(tab, "({url:location.href,title:document.title.slice(0,500)," +
                "selection:getSelection().toString().slice(0,16000),text:(document.body?.innerText||'').slice(0,16000)})");
            if (front == tab && core.Source == url) SendWeb("webExtract", result, m.ContainsKey("mode") ? m["mode"] : "");
        }
    }
}
