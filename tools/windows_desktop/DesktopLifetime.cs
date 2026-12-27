using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal sealed partial class DayShirube
{
    private const string DesktopWindowProperty = "DayShirube.Desktop.MainWindow";
    private static readonly uint RestoreMessage = RegisterWindowMessage("DayShirube.Desktop.RestoreWindow");
    private const int WmNcDestroy = 0x0082;
    private const int SwRestore = 9;
    private NotifyIcon notificationIcon;
    private ContextMenuStrip notificationMenu;

    private delegate bool EnumWindowsCallback(IntPtr window, IntPtr param);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsCallback callback, IntPtr param);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool SetProp(IntPtr window, string name, IntPtr value);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetProp(IntPtr window, string name);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr RemoveProp(IntPtr window, string name);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern uint RegisterWindowMessage(string name);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool AllowSetForegroundWindow(uint processId);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool ShowWindowAsync(IntPtr window, int command);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr window);

    protected override void OnHandleCreated(EventArgs args)
    {
        base.OnHandleCreated(args);
        SetProp(Handle, DesktopWindowProperty, new IntPtr(1));
    }

    protected override void WndProc(ref Message message)
    {
        if (RestoreMessage != 0 && message.Msg == RestoreMessage)
        {
            RestoreDesktop();
            return;
        }
        if (message.Msg == WmNcDestroy)
            RemoveProp(message.HWnd, DesktopWindowProperty);
        base.WndProc(ref message);
    }

    private static void ActivateRunningWindow()
    {
        using (var self = Process.GetCurrentProcess())
            foreach (var other in Process.GetProcessesByName(self.ProcessName))
                using (other)
                {
                    if (other.Id == self.Id || other.SessionId != self.SessionId)
                        continue;

                    // MainWindowHandle only finds visible windows. The property identifies our form even when hidden.
                    IntPtr handle = IntPtr.Zero;
                    EnumWindows((window, param) =>
                    {
                        uint processId;
                        GetWindowThreadProcessId(window, out processId);
                        if (processId != other.Id || GetProp(window, DesktopWindowProperty) == IntPtr.Zero)
                            return true;
                        handle = window;
                        return false;
                    }, IntPtr.Zero);
                    if (handle != IntPtr.Zero && RestoreMessage != 0)
                    {
                        AllowSetForegroundWindow((uint)other.Id);
                        if (PostMessage(handle, RestoreMessage, IntPtr.Zero, IntPtr.Zero))
                            return;
                    }

                    // A launch from a newer portable copy can still bring an older instance forward.
                    handle = other.MainWindowHandle;
                    if (handle == IntPtr.Zero)
                        continue;
                    if (IsIconic(handle))
                        ShowWindowAsync(handle, SwRestore);
                    SetForegroundWindow(handle);
                    return;
                }
    }

    private void AddNotificationIcon()
    {
        notificationMenu = new ContextMenuStrip();
        notificationMenu.Items.Add(T("開く", "Open"), null, (sender, args) => RestoreDesktop());
        notificationMenu.Items.Add(T("終了", "Exit"), null, (sender, args) => ExitApplication());
        notificationIcon = new NotifyIcon { ContextMenuStrip = notificationMenu, Icon = Icon, Text = Text, Visible = true };
        notificationIcon.DoubleClick += (sender, args) => RestoreDesktop();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            Microsoft.Win32.SystemEvents.SessionSwitch -= SessionChanged;
            Microsoft.Win32.SystemEvents.PowerModeChanged -= PowerChanged;
            ClearCopy();
            if (notificationIcon != null) notificationIcon.Dispose();
            if (notificationMenu != null) notificationMenu.Dispose();
        }
        base.Dispose(disposing);
    }

    private void RestoreDesktop()
    {
        if (closing || IsDisposed)
            return;
        if (!Visible)
            Show();
        if (IsIconic(Handle))
            ShowWindowAsync(Handle, SwRestore);
        Activate();
        SetForegroundWindow(Handle);
    }

    private void ExitApplication()
    {
        exitRequested = true;
        Close();
    }
}
