using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

// Tells the Microsoft Store (MSIX) copy from the copy installed by DayShirube Setup.
internal static class StorePackage
{
    private const int InsufficientBuffer = 122;
    private const int NoPackage = 15700;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetCurrentPackageFullName(ref int length, IntPtr name);

    internal static readonly bool Active = HasIdentity();

    private static bool HasIdentity()
    {
        int length = 0;
        int result = GetCurrentPackageFullName(ref length, IntPtr.Zero);
        if (result != InsufficientBuffer && result != NoPackage)
            throw new Win32Exception(result);
        return result == InsufficientBuffer;
    }
}
