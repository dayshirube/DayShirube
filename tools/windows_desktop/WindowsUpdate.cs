using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class WindowsUpdate
{
    private const string Releases = "https://github.com/dayshirube/DayShirube/releases";
    private const string Feed = "https://api.github.com/repos/dayshirube/DayShirube/releases?per_page=30";
    private const string AssetName = "DayShirube-Setup.exe";
    private const long MaxInstallerBytes = 256 * 1024 * 1024;

    internal sealed class Release
    {
        internal Version Version;
        internal string Page;
        internal string Download;
        internal string Notes;
        internal string Sha256;
    }

    internal sealed class Staged
    {
        internal string File;
        internal string Sha256;
    }

    internal static bool CanInstall
    {
        get
        {
            return BuildSigning.Certificates.Length > 0 && InstalledProduct == "DayShirube";
        }
    }

    internal static string InstalledProduct
    {
        get
        {
            string programs = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
            string running = Path.GetDirectoryName(Application.ExecutablePath);
            foreach (var product in new[] { "DayShirube", "DayShirubePreview" })
                if (string.Equals(running, Path.Combine(programs, product, "app"), StringComparison.OrdinalIgnoreCase))
                    return product;
            return null;
        }
    }

    internal static Release Check()
    {
        string versionPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "VERSION");
        var current = new Version(File.ReadAllText(versionPath).Trim());
        using (var memory = new MemoryStream())
        {
            Download(Feed, memory, 2 * 1024 * 1024, true);
            return SelectRelease(Encoding.UTF8.GetString(memory.ToArray()), current);
        }
    }

    internal static Release SelectRelease(string json, Version current)
    {
        var serializer = new JavaScriptSerializer { MaxJsonLength = 2 * 1024 * 1024 };
        var records = serializer.DeserializeObject(json) as object[];
        if (records == null)
            throw new InvalidDataException("Unexpected GitHub Releases response.");
        Release newest = null;
        foreach (var record in records)
        {
            var entry = record as Dictionary<string, object>;
            if (entry == null || !Equals(Value(entry, "draft"), false) || !Equals(Value(entry, "prerelease"), false))
                continue;
            string tag = Value(entry, "tag_name") as string ?? "";
            Version version;
            if (!Regex.IsMatch(tag, @"^v(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$") ||
                !Version.TryParse(tag.Substring(1), out version) || version <= current ||
                (newest != null && version <= newest.Version))
                continue;
            var assets = Value(entry, "assets") as object[];
            if (assets == null)
                continue;
            string download = Releases + "/download/" + tag + "/" + AssetName;
            foreach (var asset in assets)
            {
                var info = asset as Dictionary<string, object>;
                if (info == null || !Equals(Value(info, "name"), AssetName) ||
                    !Equals(Value(info, "browser_download_url"), download))
                    continue;
                string digest = Value(info, "digest") as string ?? "";
                newest = new Release {
                    Version = version, Download = download, Page = Releases + "/tag/" + tag,
                    Notes = Value(entry, "body") as string ?? "",
                    Sha256 = Regex.IsMatch(digest, @"^sha256:[0-9a-fA-F]{64}$") ? digest.Substring(7) : null
                };
                break;
            }
        }
        return newest;
    }

    private static object Value(Dictionary<string, object> map, string key)
    {
        object value;
        return map.TryGetValue(key, out value) ? value : null;
    }

    internal static Staged Prepare(Release release)
    {
        if (!CanInstall || release.Sha256 == null)
            throw new InvalidOperationException("Verified in-app installation is unavailable.");
        string directory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                        "DayShirube", "Updates");
        Directory.CreateDirectory(directory);
        string path = Path.Combine(directory, "DayShirube-" + release.Version + "-" + Guid.NewGuid().ToString("N") + "-Setup.exe");
        var staged = new Staged { File = path, Sha256 = release.Sha256 };
        try
        {
            using (var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                Download(release.Download, file, MaxInstallerBytes, false);
            using (var file = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read))
                Verify(staged, file);
            return staged;
        }
        catch
        {
            File.Delete(path);
            throw;
        }
    }

    internal static void RunVerified(Staged update)
    {
        using (var file = File.Open(update.File, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            Verify(update, file);
            // The interactive setup keeps the user's final confirmation and opens the installed app.
            using (Process.Start(new ProcessStartInfo(update.File) { UseShellExecute = true })) { }
        }
    }

    private static void Verify(Staged update, Stream installer)
    {
        string digest;
        using (var sha = SHA256.Create())
            digest = Hex(sha.ComputeHash(installer));
        if (!string.Equals(digest, update.Sha256, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Installer SHA-256 did not match GitHub Releases.");

        string system = Environment.GetFolderPath(Environment.SpecialFolder.System);
        var start = new ProcessStartInfo {
            FileName = Path.Combine(system, "WindowsPowerShell", "v1.0", "powershell.exe"),
            Arguments = "-NoProfile -NonInteractive -Command \"$s=Get-AuthenticodeSignature -LiteralPath $env:DAYSHIRUBE_VERIFY_INSTALLER; " +
                        "if($s.Status -ne 'Valid'){exit 1}; $sha=[Security.Cryptography.SHA256]::Create(); " +
                        "[BitConverter]::ToString($sha.ComputeHash($s.SignerCertificate.RawData)).Replace('-','')\"",
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true
        };
        start.EnvironmentVariables["DAYSHIRUBE_VERIFY_INSTALLER"] = update.File;
        using (var process = Process.Start(start))
        {
            var output = process.StandardOutput.ReadToEndAsync();
            if (!process.WaitForExit(30000))
            {
                process.Kill();
                throw new TimeoutException("Windows could not verify the installer signature in time.");
            }
            if (process.ExitCode != 0 || Array.IndexOf(BuildSigning.Certificates, output.GetAwaiter().GetResult().Trim().ToUpperInvariant()) < 0)
                throw new InvalidDataException("Windows could not verify a trusted DayShirube publisher.");
        }
    }

    private static string Hex(byte[] data) { return BitConverter.ToString(data).Replace("-", ""); }

    private static void Download(string location, Stream destination, long limit, bool feed)
    {
        for (int redirects = 0; redirects < 5; redirects++)
        {
            var url = new Uri(location, UriKind.Absolute);
            bool allowed = feed ? url.Host == "api.github.com" :
                (url.Host == "github.com" || url.Host == "release-assets.githubusercontent.com" || url.Host == "objects.githubusercontent.com");
            if (!allowed || url.Scheme != Uri.UriSchemeHttps || !url.IsDefaultPort || url.UserInfo.Length != 0)
                throw new InvalidDataException("Unexpected download host.");

            var request = (HttpWebRequest)WebRequest.Create(url);
            request.UserAgent = "DayShirube-Windows";
            request.Accept = feed ? "application/vnd.github+json" : "application/octet-stream";
            request.AllowAutoRedirect = false;
            request.Timeout = 15000;
            request.ReadWriteTimeout = 15000;
            using (var response = (HttpWebResponse)request.GetResponse())
            {
                int code = (int)response.StatusCode;
                if (!feed && (code == 301 || code == 302 || code == 303 || code == 307 || code == 308))
                {
                    location = new Uri(url, response.Headers["Location"]).AbsoluteUri;
                    continue;
                }
                if (code != 200 || response.ContentLength > limit)
                    throw new InvalidDataException("Unexpected download response.");
                using (var source = response.GetResponseStream())
                {
                    var buffer = new byte[65536];
                    long received = 0;
                    int read;
                    while ((read = source.Read(buffer, 0, buffer.Length)) != 0)
                    {
                        received += read;
                        if (received > limit)
                            throw new InvalidDataException("Download exceeded the size limit.");
                        destination.Write(buffer, 0, read);
                    }
                }
                return;
            }
        }
        throw new InvalidDataException("Too many installer download redirects.");
    }
}

internal sealed partial class DayShirube
{
    private ToolStripMenuItem updateItem;
    private WindowsUpdate.Release availableUpdate;
    private bool updateBusy;
    private Timer updateTimer;
    private Uri networkSetting;

    private void AddApplicationMenu()
    {
        var menu = new MenuStrip();
        var application = new ToolStripMenuItem("DayShirube");
        if (!StorePackage.Active)
        {
            updateItem = new ToolStripMenuItem(T("更新を確認", "Check for updates"));
            updateItem.Click += async (sender, args) => await CheckUpdate(true);
            application.DropDownItems.Add(updateItem);
        }
        application.DropDownItems.Add(T("終了", "Exit"), null, (sender, args) => ExitApplication());
        menu.Items.Add(application);
        Controls.Add(menu);
        menu.SendToBack();   // docking goes from back to front: the menu takes its row first, the page fills the rest
        MainMenuStrip = menu;
    }

    private async void StartUpdateChecks(Uri page)
    {
        if (StorePackage.Active)
            return;   // the Microsoft Store updates this copy
        networkSetting = new Uri(page, "/api/network");
        updateTimer = new Timer { Interval = 6 * 60 * 60 * 1000 };
        updateTimer.Tick += async (sender, args) => await CheckUpdate(false);
        FormClosed += (sender, args) => updateTimer.Dispose();
        updateTimer.Start();
        await CheckUpdate(false);
    }

    // Settings > Network can hold back automatic checks. Without an answer the next one is six hours away; the menu always works.
    private bool NetworkQuiet()
    {
        using (var client = new WebClient { Proxy = null })
            return client.DownloadString(networkSetting).Contains("\"quiet\": true");
    }

    private async Task CheckUpdate(bool interactive)
    {
        if (updateBusy || closing)
            return;
        updateBusy = true;
        updateItem.Enabled = false;
        try
        {
            if (!interactive && await Task.Run(() => NetworkQuiet()))
                return;
            availableUpdate = availableUpdate != null && interactive ? availableUpdate : await Task.Run(() => WindowsUpdate.Check());
            if (closing || IsDisposed)
                return;
            updateItem.Text = availableUpdate == null ? T("更新を確認", "Check for updates") :
                T("更新あり ", "Update available ") + availableUpdate.Version;
            if (!interactive)
                return;
            if (availableUpdate == null)
            {
                MessageBox.Show(this, T("利用できる新しい Windows 版はありません。", "No newer Windows version is available."), Text);
                return;
            }
            var update = availableUpdate;
            bool canInstall = WindowsUpdate.CanInstall && update.Sha256 != null;
            var notes = update.Notes.Length > 1800 ? update.Notes.Substring(0, 1800) + "…" : update.Notes;
            string detail = "DayShirube " + update.Version + "\n\n" + notes + "\n\n" +
                (canInstall ? T("署名を確認してセットアップを開きますか？", "Verify and open the installer?") :
                    T("公式のリリースページを開きますか？", "Open the official release page?"));
            if (MessageBox.Show(this, detail, Text, MessageBoxButtons.YesNo, MessageBoxIcon.Information) != DialogResult.Yes)
                return;
            if (!canInstall)
            {
                OpenInBrowser(update.Page);
                return;
            }
            var staged = await Task.Run(() => WindowsUpdate.Prepare(update));
            if (closing || IsDisposed)
                return;
            pendingInstaller = staged;
            ExitApplication();
        }
        catch (Exception error)
        {
            if (interactive && !closing && !IsDisposed)
                MessageBox.Show(this, T("更新を確認できませんでした。", "Could not check or prepare the update.") + "\n\n" + error.Message, Text);
        }
        finally
        {
            updateBusy = false;
            if (!IsDisposed)
                updateItem.Enabled = true;
        }
    }
}
