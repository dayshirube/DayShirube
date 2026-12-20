using System;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

// The startup mark (app/startup.html) over the window until the first screen is ready.
// It is decoration: when it cannot be shown, the plain text in `status` stays and startup goes on.
internal sealed partial class DayShirube
{
    private WebView2 cover;
    private bool firstScreenReady;

    private static string StartupPage
    {
        get { return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app", "startup.html"); }
    }

    // The theme chosen in the app is only known from the last run. Before that, follow Windows.
    private static string StartupTheme()
    {
        using (var settings = Registry.CurrentUser.OpenSubKey(PreferencesKey))
        {
            string saved = settings == null ? null : settings.GetValue("Theme") as string;
            if (saved == "light" || saved == "dark")
                return saved;
        }
        using (var windows = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
        {
            object light = windows == null ? null : windows.GetValue("AppsUseLightTheme");
            return light is int && (int)light == 0 ? "dark" : "light";
        }
    }

    // Until the web view can draw, show the backdrop colour of startup.css so that nothing flashes.
    private void PrepareStartup()
    {
        bool dark = StartupTheme() == "dark";
        status.BackColor = dark ? Color.FromArgb(0x0d, 0x0d, 0x0d) : Color.FromArgb(0xf4, 0xf4, 0xf1);
        status.ForeColor = dark ? Color.FromArgb(0xf0, 0xef, 0xec) : Color.FromArgb(0x0b, 0x0b, 0x0b);
        if (!File.Exists(StartupPage))
            ShowStartingText();
        Deactivate += (sender, args) => RememberTheme();
    }

    private void ShowStartingText()
    {
        status.Text = T("DayShirube を起動しています…", "Starting DayShirube…");
    }

    private async void ShowCover(CoreWebView2Environment environment)
    {
        if (!File.Exists(StartupPage))
            return;
        var page = new WebView2 { Dock = DockStyle.Fill, TabStop = false, DefaultBackgroundColor = status.BackColor };
        try
        {
            cover = page;
            SuspendLayout();   // Add puts it behind the menu, where it would fill the menu's row too
            Controls.Add(page);
            Controls.SetChildIndex(page, Controls.GetChildIndex(status) + 1);   // behind `status` until the mark is loaded
            ResumeLayout();
            await page.EnsureCoreWebView2Async(environment);
            if (cover != page)
                return;
            page.CoreWebView2.Settings.IsWebMessageEnabled = false;
            page.CoreWebView2.Settings.AreHostObjectsAllowed = false;
            page.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            page.NavigationCompleted += (sender, args) =>
            {
                if (cover != page || firstScreenReady)
                    return;
                if (args.IsSuccess)
                    Controls.SetChildIndex(page, Controls.GetChildIndex(status));
                else
                    DropCover();
            };
            page.CoreWebView2.Navigate(new Uri(StartupPage).AbsoluteUri + "?theme=" + StartupTheme());
        }
        catch (Exception)
        {
            if (cover == page)
                DropCover();
        }
    }

    // A window cannot fade over another one here, so the mark fades inside its own page.
    // The backdrop is the same as the app's, so the screen then takes over without a jump.
    private async void LiftCover()
    {
        if (firstScreenReady)
            return;
        firstScreenReady = true;
        var page = cover;
        if (page != null && page.CoreWebView2 != null)
        {
            try
            {
                var fade = page.CoreWebView2.ExecuteScriptAsync(
                    "document.getElementById('startup')?.animate({ opacity: 0 }, { duration: 220, fill: 'forwards' })");
                await Task.WhenAny(fade, Task.Delay(220));
                await Task.Delay(220);
            }
            catch (Exception) { }   // the page is gone: there is nothing left to fade
        }
        if (closing || IsDisposed)
            return;
        status.Hide();
        DropCover();
        if (ActiveForm == this)
            view.Focus();
    }

    private void DropCover()
    {
        var page = cover;
        cover = null;
        if (!firstScreenReady)
            ShowStartingText();
        if (page == null || page.IsDisposed)
            return;
        Controls.Remove(page);
        page.Dispose();
    }

    private async void RememberTheme()
    {
        if (!firstScreenReady || closing || IsDisposed || view.CoreWebView2 == null)
            return;
        try
        {
            string theme = (await view.CoreWebView2.ExecuteScriptAsync("document.documentElement.dataset.theme || ''")).Trim('"');
            using (var settings = Registry.CurrentUser.CreateSubKey(PreferencesKey))
                settings.SetValue("Theme", theme);
        }
        catch (Exception) { }   // only the colour of the next start depends on it
    }
}
