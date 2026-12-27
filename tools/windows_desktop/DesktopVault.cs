using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
using Map = System.Collections.Generic.Dictionary<string, object>;

internal sealed partial class DayShirube
{
    private int vaultGeneration;
    private bool verifying;
    private uint secretClipboard;

    [DllImport("user32.dll")]
    private static extern uint GetClipboardSequenceNumber();

    private void LockVault()
    {
        vaultGeneration++;
        foreach (var tab in sites.Values) tab.FillTicket = null;
        ClearCopy();
        if (!closing && !view.IsDisposed && view.CoreWebView2 != null) SendWeb("vaultLock");
    }

    private void SessionChanged(object sender, SessionSwitchEventArgs e)
    {
        if (e.Reason == SessionSwitchReason.SessionLock || e.Reason == SessionSwitchReason.SessionLogoff ||
            e.Reason == SessionSwitchReason.RemoteDisconnect || e.Reason == SessionSwitchReason.ConsoleDisconnect)
            if (IsHandleCreated && !IsDisposed) BeginInvoke((Action)LockVault);
    }

    private void PowerChanged(object sender, PowerModeChangedEventArgs e)
    {
        if (e.Mode == PowerModes.Suspend && IsHandleCreated && !IsDisposed) BeginInvoke((Action)LockVault);
    }

    private void ClearCopy()
    {
        if (secretClipboard == 0 || secretClipboard != GetClipboardSequenceNumber()) return;
        try { Clipboard.Clear(); secretClipboard = 0; } catch (ExternalException) { }
    }

    private async Task CopyForOneMinute(string text)
    {
        var data = new DataObject();
        data.SetText(text);
        data.SetData("ExcludeClipboardContentFromMonitorProcessing", new MemoryStream(new byte[4]));
        Clipboard.SetDataObject(data, true);
        var sequence = secretClipboard = GetClipboardSequenceNumber();
        await Task.Delay(60000);
        if (secretClipboard == sequence) ClearCopy();
    }

    private async Task VaultRequest(string op, Map m)
    {
        string id = m.ContainsKey("vault") ? (string)m["vault"] : "";
        int generation = vaultGeneration;
        if (op == "vaultState")
        {
            bool available = await WindowsHello.Available();
            bool stored = false;
            try { stored = available && WindowsHello.Stored(id); } catch (Exception) { }
            if (generation == vaultGeneration)
                SendWeb("vaultState", new { windows = true, touch = available, enrolled = stored });
            return;
        }
        if (op == "vaultForget")
        {
            vaultGeneration++;
            File.Delete(WindowsHello.Location(id));
            return;
        }
        if (op == "vaultEnroll")
        {
            bool saved = false;
            byte[] raw = null;
            try
            {
                if (Visible && !verifying && await WindowsHello.Available() && generation == vaultGeneration)
                {
                    raw = Convert.FromBase64String((string)m["key"]);
                    WindowsHello.Save(id, raw);
                    saved = true;
                }
            }
            catch (Exception) { }
            finally { if (raw != null) Array.Clear(raw, 0, raw.Length); }
            SendWeb("vaultEnrolled", new { ok = saved });
            return;
        }
        if (op != "vaultOpen" || verifying) return;
        verifying = true;
        byte[] key = null;
        bool gone = false;
        try
        {
            gone = !WindowsHello.Stored(id);
            if (!gone && Visible && await WindowsHello.Verify(Handle, T("DayShirube のパスワード保管庫を開く", "Unlock the DayShirube password vault"))
                && generation == vaultGeneration && Visible && !closing && WorkspacePage(view.CoreWebView2.Source))
            {
                key = WindowsHello.Read(id);
                gone = key == null;
            }
        }
        catch (Exception) { gone = true; }
        finally
        {
            verifying = false;
            try
            {
                if (generation == vaultGeneration)
                    SendWeb("vaultKey", new { key = key == null ? "" : Convert.ToBase64String(key), gone, ticket = m["ticket"] });
            }
            finally { if (key != null) Array.Clear(key, 0, key.Length); }
        }
    }

    // The person has selected a saved item. Never read a password from the page.
    private async Task PasswordRequest(string op, SiteTab tab, Map m)
    {
        Uri uri;
        bool valid = tab != null && tab.Ready && tab == front && tab.Page.Visible && !tab.Loading &&
                     SiteUrl(tab.Page.CoreWebView2.Source, out uri) && uri.Scheme == "https" && uri.IsDefaultPort;
        if (op == "pageHost")
        {
            if (!valid) { SendWeb("webPwHost", new { }); return; }
            tab.FillAddress = tab.Page.CoreWebView2.Source;
            tab.FillTicket = Guid.NewGuid().ToString("N");
            tab.FillUntil = DateTime.UtcNow.AddMinutes(2);
            SendWeb("webPwHost", new { host = new Uri(tab.FillAddress).Host, ticket = tab.FillTicket });
            return;
        }
        bool done = false;
        try
        {
            if (tab == null || !tab.Ready || tab.Loading || tab.Page.IsDisposed || !Visible ||
                (front != null && tab != front) || tab.FillTicket == null || tab.FillTicket != (string)m["ticket"] ||
                DateTime.UtcNow > tab.FillUntil || tab.FillAddress != tab.Page.CoreWebView2.Source ||
                new Uri(tab.FillAddress).Host != (string)m["host"]) return;
            tab.FillTicket = null;
            const string script = @"(x=>{
              if(location.href!==x.url || location.protocol!=='https:' || window!==top) return false;
              const visible = e=>e.checkVisibility({opacityProperty:true,visibilityProperty:true}) && e.getClientRects().length && !e.disabled && !e.readOnly;
              const fields=[...document.querySelectorAll('input[type=password]')].filter(visible);
              if(fields.length!==1 || fields[0].value || fields[0].autocomplete==='new-password')return false;
              const pw=fields[0], form=pw.form;
              if(form && new URL(form.action,location.href).origin!==location.origin) return false;
              const users=[...(form||document).querySelectorAll('input')].filter(e=>visible(e)&&['text','email'].includes(e.type)&&e.autocomplete!=='one-time-code');
              const user=users.find(e=>e.autocomplete==='username') || (users.length===1 ? users[0] : null);
              if(users.length && !user) return false;
              if(user && user.value && x.user && user.value!==x.user)return false;
              if(user && !user.value && x.user) user.value=x.user;
              pw.value=x.pw;
              if(user) user.dispatchEvent(new Event('input',{bubbles:true}));
              pw.dispatchEvent(new Event('input',{bubbles:true}));
              return true;
            })";
            var data = new { url = tab.FillAddress, user = (string)m["user"], pw = (string)m["pw"] };
            done = true.Equals(await EvaluateSite(tab, script + "(" + webJson.Serialize(data) + ")"));
        }
        finally { SendWeb("webPwFilled", new { ok = done }); }
    }
}
