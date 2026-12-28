using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Globalization;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed partial class DayShirube : Form
{
    private const string ReadyPrefix = "DAYSHIRUBE_READY=";
    private const string DesktopMutex = @"Local\DayShirube.Desktop";
    private static readonly string PreferencesKey = @"Software\" + (WindowsUpdate.InstalledProduct ?? "DayShirube") + @"\Desktop";
    private readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
    private readonly Label status = new Label { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter };
    private readonly string workspace;
    private readonly int? port;
    private readonly bool startMinimized;
    private Process backend;
    private bool exitRequested;
    private bool closing;
    private bool canClose;
    private WindowsUpdate.Staged pendingInstaller;

    private static string T(string japanese, string english)
    {
        return CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "ja" ? japanese : english;
    }

    [STAThread]
    private static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        try
        {
            int? port = null;
            string workspace = null;
            bool minimized = false;
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--minimized")
                    minimized = true;
                else if (i + 1 < args.Length && args[i] == "--workspace")
                    workspace = Path.GetFullPath(args[++i]);
                else
                {
                    int specifiedPort;
                    if (i + 1 >= args.Length || args[i] != "--port" ||
                        !int.TryParse(args[++i], out specifiedPort) || specifiedPort < 1 || specifiedPort > 65535)
                        throw new ArgumentException(T("使い方: DayShirube.exe [--workspace フォルダ] [--port ポート番号] [--minimized]",
                                                      "Usage: DayShirube.exe [--workspace folder] [--port port] [--minimized]"));
                    port = specifiedPort;
                }
            }

            WindowsUpdate.Staged update;
            bool primary;
            using (var instance = new Mutex(false, DesktopMutex, out primary))
            {
                if (!primary)
                {
                    if (!minimized)
                        ActivateRunningWindow();
                    return;
                }
                using (var window = new DayShirube(workspace, port, minimized))
                {
                    Application.Run(window);
                    update = window.pendingInstaller;
                }
            }
            if (update != null)
                WindowsUpdate.RunVerified(update);
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "DayShirube", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private DayShirube(string workspace, int? port, bool minimized)
    {
        this.workspace = workspace;
        this.port = port;
        startMinimized = minimized;
        Text = "DayShirube";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(1180, 720);
        MinimumSize = new Size(480, 360);
        StartPosition = FormStartPosition.CenterScreen;
        PrepareStartup();
        Controls.Add(view);
        Controls.Add(status);
        status.BringToFront();
        AddApplicationMenu();
        AddNotificationIcon();
        RestoreWindow();
        if (startMinimized)
            WindowState = FormWindowState.Minimized;
        Shown += Start;
    }

    protected override bool ShowWithoutActivation
    {
        get { return startMinimized && WindowState == FormWindowState.Minimized; }
    }

    private async void Start(object sender, EventArgs args)
    {
        try
        {
            string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                          "DayShirube", "WebView2");
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: profile);
            if (closing || IsDisposed)
                return;
            ShowCover(environment);
            await view.EnsureCoreWebView2Async(environment);
            var browser = view.CoreWebView2;
            browser.Settings.AreHostObjectsAllowed = false;
            Uri url = await StartServer();
            if (closing || IsDisposed)
                return;

            browser.NavigationStarting += (s, e) =>
            {
                Uri destination;
                if (TryLocalUrl(e.Uri, out destination) && destination.Port == url.Port)
                    return;
                e.Cancel = true;
                OpenInBrowser(e.Uri);
            };
            browser.NewWindowRequested += (s, e) =>
            {
                e.Handled = true;
                OpenInBrowser(e.Uri);
            };
            browser.NavigationCompleted += (s, e) =>
            {
                if (e.IsSuccess)
                    LiftCover();
                else if (!firstScreenReady && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                {
                    DropCover();
                    status.Text = T("DayShirube の画面を読み込めませんでした。メニューから終了して開き直してください。",
                                    "DayShirube could not load the workspace. Choose Exit from the menu, then open DayShirube again.");
                }
            };

            await EnableWebPanels(environment, browser, url.Port);
            browser.Navigate(url.AbsoluteUri);
            StartUpdateChecks(url);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            ShowStartupError(T("Microsoft Edge WebView2 Runtime が必要です。セットアップをやり直してください。",
                               "Microsoft Edge WebView2 Runtime is required. Run DayShirube Setup again.") + "\n" +
                             "https://developer.microsoft.com/microsoft-edge/webview2/");
        }
        catch (Exception error)
        {
            ShowStartupError(error.Message);
        }
    }

    private async Task<Uri> StartServer()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        var start = new ProcessStartInfo
        {
            FileName = Path.Combine(root, "runtime", "python.exe"),
            Arguments = "-X utf8 tools\\first_run.py --desktop --managed",
            WorkingDirectory = root,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        if (!File.Exists(start.FileName) || !File.Exists(Path.Combine(root, "tools", "first_run.py")))
            throw new InvalidOperationException(T("DayShirube のファイルが見つかりません。セットアップをやり直すか、ZIP をすべて展開してください。",
                                                  "DayShirube files are missing. Run Setup again or extract the complete ZIP."));
        start.EnvironmentVariables["PYTHONUTF8"] = "1";
        start.EnvironmentVariables.Remove("BRIDGE_WINDOWS_STORE");
        if (StorePackage.Active)
        {
            // Windows deletes a package's AppData on uninstall. The server falls back to %USERPROFILE%\DayShirube.
            start.EnvironmentVariables["BRIDGE_WINDOWS_STORE"] = "1";
            start.EnvironmentVariables.Remove("BRIDGE_WINDOWS_WORKSPACE_DEFAULT");
        }
        else if (WindowsUpdate.InstalledProduct != null)
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            start.EnvironmentVariables["BRIDGE_WINDOWS_WORKSPACE_DEFAULT"] = Path.Combine(local, "DayShirube", "Workspace");
        }
        if (port.HasValue)
            start.Arguments += " --port " + port.Value;
        if (workspace != null)
            start.EnvironmentVariables["BRIDGE_HOME"] = workspace;

        var process = Process.Start(start);
        backend = process;
        var errors = process.StandardError.ReadToEndAsync();
        var output = new StringBuilder();
        bool owned = false;
        string line;
        while ((line = await process.StandardOutput.ReadLineAsync()) != null)
        {
            if (line == "DAYSHIRUBE_OWNED=1")
                owned = true;
            else if (line.StartsWith(ReadyPrefix, StringComparison.Ordinal))
            {
                Uri url;
                if (!TryLocalUrl(line.Substring(ReadyPrefix.Length).Trim(), out url) ||
                    (port.HasValue && url.Port != port.Value))
                    break;
                if (owned)
                    WatchBackend(process);
                return url;
            }
            output.AppendLine(line);
            if (output.Length > 1500)
                output.Remove(0, output.Length - 1500);
        }
        string details = errors.IsCompleted ? errors.Result.Trim() : "";
        if (details.Length > 1500)
            details = details.Substring(details.Length - 1500);
        throw new InvalidOperationException(T("DayShirube を起動できませんでした。", "DayShirube could not start.") +
                                            "\n\n" + (details.Length == 0 ? output.ToString().Trim() : details));
    }

    private async void WatchBackend(Process process)
    {
        await Task.Run(() => process.WaitForExit());
        if (!closing && !IsDisposed)
            ShowStartupError(T("サーバーが停止しました。DayShirube を開き直してください。ログはワークスペースの .bridge/serve.log にあります。",
                               "The server stopped. Reopen DayShirube. See .bridge/serve.log in your workspace."));
    }

    protected override async void OnFormClosing(FormClosingEventArgs args)
    {
        if (canClose || args.CloseReason == CloseReason.WindowsShutDown)
        {
            if (Visible) SaveWindow();
            if (backend != null) backend.StandardInput.Close();
            base.OnFormClosing(args);
            return;
        }
        args.Cancel = true;
        if (closing)
            return;
        if (args.CloseReason == CloseReason.UserClosing && !exitRequested)
        {
            SaveWindow();
            LockVault();
            Hide();
            return;
        }
        closing = true;
        if (backend != null)
        {
            backend.StandardInput.Close();
            if (!await Task.Run(() => backend.WaitForExit(15000)))
            {
                pendingInstaller = null;
                MessageBox.Show(this, T("サーバーの終了を確認できませんでした。ログは .bridge/serve.log にあります。",
                                       "The server did not stop in time. See .bridge/serve.log in your workspace."), Text);
            }
        }
        // Close on the next UI iteration, including when startup never reached the backend.
        BeginInvoke((Action)(() => { canClose = true; Close(); }));
    }

    private void RestoreWindow()
    {
        using (var settings = Registry.CurrentUser.OpenSubKey(PreferencesKey))
        {
            if (settings == null)
                return;
            var saved = new Rectangle((int)settings.GetValue("X", 0), (int)settings.GetValue("Y", 0),
                                      (int)settings.GetValue("Width", 0), (int)settings.GetValue("Height", 0));
            var screen = Screen.FromRectangle(saved).WorkingArea;
            var visible = Rectangle.Intersect(saved, screen);
            if (visible.Width >= 160 && visible.Height >= 80)
            {
                StartPosition = FormStartPosition.Manual;
                Bounds = saved;
            }
            if ((int)settings.GetValue("Maximized", 0) == 1)
                WindowState = FormWindowState.Maximized;
        }
    }

    private void SaveWindow()
    {
        if (startMinimized && WindowState == FormWindowState.Minimized)
            return;
        var bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        using (var settings = Registry.CurrentUser.CreateSubKey(PreferencesKey))
        {
            settings.SetValue("X", bounds.X);
            settings.SetValue("Y", bounds.Y);
            settings.SetValue("Width", bounds.Width);
            settings.SetValue("Height", bounds.Height);
            settings.SetValue("Maximized", WindowState == FormWindowState.Maximized ? 1 : 0);
        }
    }

    private static bool TryLocalUrl(string value, out Uri url)
    {
        return Uri.TryCreate(value, UriKind.Absolute, out url) && url.Scheme == Uri.UriSchemeHttp &&
               url.Host == "localhost" && url.UserInfo.Length == 0;
    }

    private void OpenInBrowser(string value)
    {
        Uri url;
        if (!Uri.TryCreate(value, UriKind.Absolute, out url) ||
            (url.Scheme != Uri.UriSchemeHttp && url.Scheme != Uri.UriSchemeHttps && url.Scheme != Uri.UriSchemeMailto))
            return;
        try
        {
            Process.Start(new ProcessStartInfo(url.AbsoluteUri) { UseShellExecute = true });
        }
        catch (System.ComponentModel.Win32Exception)
        {
            MessageBox.Show(this, T("リンクを開けませんでした。", "Could not open the link.") + "\n" + url,
                            Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    private void ShowStartupError(string message)
    {
        if (IsDisposed)
            return;
        RestoreDesktop();
        MessageBox.Show(this, message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
        ExitApplication();
    }
}
