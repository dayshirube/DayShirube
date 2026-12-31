using System;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("DayShirube")]

internal sealed class DayShirubeNotification : NativeWindow, IDisposable
{
    private const int NotifyMessage = 0x8000;
    private const int BalloonShown = 0x402;
    private const int BalloonHidden = 0x403;
    private const int BalloonTimedOut = 0x404;
    private const int BalloonClicked = 0x405;
    private const uint AddIcon = 0;
    private const uint ModifyIcon = 1;
    private const uint DeleteIcon = 2;
    private const uint IconMessage = 1;
    private const uint IconImage = 2;
    private const uint IconTooltip = 4;
    private const uint IconNotification = 0x10;
    private const uint CustomIcon = 4;
    private const uint NoSound = 0x10;
    private const uint LargeIcon = 0x20;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct NotifyIconData
    {
        public int Size;
        public IntPtr Window;
        public uint Id, Flags, Callback;
        public IntPtr Icon;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Tip;
        public uint State, StateMask;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Body;
        public uint Timeout;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Title;
        public uint Style;
        public Guid Guid;
        public IntPtr BalloonIcon;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern bool Shell_NotifyIcon(uint command, ref NotifyIconData data);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

    [DllImport("winmm.dll", CharSet = CharSet.Unicode)]
    private static extern bool PlaySound(string alias, IntPtr module, uint flags);

    private readonly Uri destination;
    private NotifyIconData data;
    private bool added;
    private string soundAlias;

    private DayShirubeNotification(string link)
    {
        Uri uri;
        if (Uri.TryCreate(link, UriKind.Absolute, out uri) && uri.IsLoopback &&
            (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps))
            destination = uri;
        CreateHandle(new CreateParams());
    }

    private bool Show(string title, string body, string sound, Icon icon)
    {
        data = new NotifyIconData
        {
            Size = Marshal.SizeOf(typeof(NotifyIconData)),
            Window = Handle,
            Id = 1,
            Flags = IconImage | IconTooltip | IconMessage,
            Callback = NotifyMessage,
            Tip = "DayShirube",
            Icon = icon.Handle
        };
        added = Shell_NotifyIcon(AddIcon, ref data);
        if (!added)
            return false;

        // Windows uses the custom balloon image even when no package icon is registered.
        data.Flags = IconNotification;
        data.Title = Limit(title, 63);
        data.Body = Limit(body, 255);
        data.Style = CustomIcon | LargeIcon;
        if (sound != "Default")
        {
            data.Style |= NoSound;
            if (sound.Length > 0)
                soundAlias = "Notification." + sound;
        }
        data.BalloonIcon = icon.Handle;
        return Shell_NotifyIcon(ModifyIcon, ref data);
    }

    private static string Limit(string text, int length)
    {
        if (text.Length <= length)
            return text;
        if (char.IsHighSurrogate(text[length - 1]))
            length--;
        return text.Substring(0, length);
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == NotifyMessage)
        {
            int action = message.LParam.ToInt32();
            if (action == BalloonShown && soundAlias != null)
                PlaySound(soundAlias, IntPtr.Zero, 0x10003); // SND_ALIAS | SND_ASYNC | SND_NODEFAULT
            if (action == BalloonClicked && destination != null)
            {
                try { Process.Start(destination.AbsoluteUri); }
                catch (System.ComponentModel.Win32Exception) { }
            }
            if (action == BalloonClicked || action == BalloonHidden || action == BalloonTimedOut)
                Application.ExitThread();
        }
        base.WndProc(ref message);
    }

    public void Dispose()
    {
        if (added)
            Shell_NotifyIcon(DeleteIcon, ref data);
        DestroyHandle();
    }

    private static string ReadValue()
    {
        return Encoding.UTF8.GetString(Convert.FromBase64String(Console.ReadLine() ?? ""));
    }

    [STAThread]
    private static int Main(string[] args)
    {
        bool packaged = args.Length == 3 && args[2] == "--packaged";
        if (args.Length != 2 && !packaged)
            return 1;
        if (!packaged)   // a packaged process keeps the ID that Windows gave it
            SetCurrentProcessExplicitAppUserModelID("DayShirube");
        string title = ReadValue();
        string body = ReadValue();
        string link = ReadValue();
        string sound = ReadValue();
        using (var notice = new DayShirubeNotification(link))
        using (var icon = new Icon(args[0], 48, 48))
        using (var ready = EventWaitHandle.OpenExisting(args[1]))
        using (var timer = new System.Windows.Forms.Timer { Interval = 60000 })
        {
            if (!notice.Show(title, body, sound, icon))
                return 1;
            ready.Set();
            timer.Tick += (sender, eventArgs) => Application.ExitThread();
            timer.Start();
            Application.Run();
            return 0;
        }
    }
}
