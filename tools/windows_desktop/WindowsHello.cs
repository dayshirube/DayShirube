using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using Windows.Foundation;
using Windows.Security.Credentials.UI;

// Hello gates release inside DayShirube. DPAPI protects the cached data key at
// rest for this Windows account. The passphrase and the ledger stay in the app.
internal static class WindowsHello
{
    [ComImport, Guid("39E050C3-4E74-441A-8DC0-B81104DF949C"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
    private interface IVerifier
    {
        [return: MarshalAs(UnmanagedType.IInspectable)]
        object RequestVerificationForWindowAsync(IntPtr window, [MarshalAs(UnmanagedType.HString)] string message, ref Guid iid);
    }

    private static async Task<T> Finish<T>(IAsyncOperation<T> operation)
    {
        try
        {
            while (operation.Status == AsyncStatus.Started) await Task.Delay(80);
            return operation.GetResults();
        }
        finally { operation.Close(); }
    }

    internal static async Task<bool> Available()
    {
        try { return await Finish(UserConsentVerifier.CheckAvailabilityAsync()) == UserConsentVerifierAvailability.Available; }
        catch (Exception) { return false; }
    }

    internal static async Task<bool> Verify(IntPtr window, string message)
    {
        var verifier = (IVerifier)WindowsRuntimeMarshal.GetActivationFactory(typeof(UserConsentVerifier));
        var iid = typeof(IAsyncOperation<UserConsentVerificationResult>).GUID;
        var op = (IAsyncOperation<UserConsentVerificationResult>)verifier.RequestVerificationForWindowAsync(window, message, ref iid);
        return await Finish(op) == UserConsentVerificationResult.Verified;
    }

    private static byte[] Entropy(string id)
    {
        return Encoding.UTF8.GetBytes("DayShirube.WindowsHello.v1/" + id);
    }

    internal static string Location(string id)
    {
        var bytes = Convert.FromBase64String(id);
        if (bytes.Length != 16 || Convert.ToBase64String(bytes) != id) throw new FormatException();
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DayShirube",
                            "WindowsHello", BitConverter.ToString(bytes) + ".bin");
    }

    internal static void Save(string id, byte[] raw)
    {
        if (raw.Length != 32) throw new FormatException();
        var data = new byte[40];
        try
        {
            Buffer.BlockCopy(BitConverter.GetBytes(DateTime.UtcNow.Ticks), 0, data, 0, 8);
            Buffer.BlockCopy(raw, 0, data, 8, 32);
            string file = Location(id);
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllBytes(file, ProtectedData.Protect(data, Entropy(id), DataProtectionScope.CurrentUser));
        }
        finally { Array.Clear(data, 0, data.Length); }
    }

    internal static bool Stored(string id)
    {
        if (String.IsNullOrEmpty(id)) return false;
        string path = Location(id);
        if (!File.Exists(path)) return false;
        var age = DateTime.UtcNow - File.GetLastWriteTimeUtc(path);
        if (age >= TimeSpan.Zero && age < TimeSpan.FromDays(14)) return true;
        File.Delete(path);
        return false;
    }

    internal static byte[] Read(string id)
    {
        if (!Stored(id)) return null;
        var data = ProtectedData.Unprotect(File.ReadAllBytes(Location(id)), Entropy(id), DataProtectionScope.CurrentUser);
        try
        {
            if (data.Length != 40) return null;
            var age = DateTime.UtcNow - new DateTime(BitConverter.ToInt64(data, 0), DateTimeKind.Utc);
            if (age < TimeSpan.Zero || age >= TimeSpan.FromDays(14)) return null;
            var raw = new byte[32];
            Buffer.BlockCopy(data, 8, raw, 0, 32);
            return raw;
        }
        finally { Array.Clear(data, 0, data.Length); }
    }
}
