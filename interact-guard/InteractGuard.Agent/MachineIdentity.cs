using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace InteractGuard;

/// <summary>
/// Stable per-PC identity. Never uses random Guid (that caused duplicate agent rows).
/// </summary>
public static class MachineIdentity
{
    private static string? _cached;

    public static string Hostname
    {
        get
        {
            try { return Environment.MachineName; }
            catch { return "unknown"; }
        }
    }

    public static string WindowsUser
    {
        get
        {
            try
            {
                var domain = Environment.UserDomainName;
                var user = Environment.UserName;
                if (string.IsNullOrWhiteSpace(domain)) return user ?? "unknown";
                if (string.IsNullOrWhiteSpace(user)) return domain;
                return $"{domain}\\{user}";
            }
            catch
            {
                return "unknown";
            }
        }
    }

    public static string GetOrCreate()
    {
        if (!string.IsNullOrEmpty(_cached)) return _cached!;

        var path = Path.Combine(AppSettings.DataDir, "machine-id.txt");
        var deterministic = ComputeDeterministicId();

        try
        {
            Directory.CreateDirectory(AppSettings.DataDir);
            if (File.Exists(path))
            {
                var existing = (File.ReadAllText(path) ?? "").Trim();
                // Prefer deterministic id so reinstalls / wiped AppData don't spawn new rows
                if (existing.Length >= 8 && existing.Length <= 128 &&
                    string.Equals(existing, deterministic, StringComparison.OrdinalIgnoreCase))
                {
                    _cached = existing;
                    return _cached;
                }
            }
        }
        catch
        {
            /* rewrite below */
        }

        _cached = deterministic;
        try
        {
            Directory.CreateDirectory(AppSettings.DataDir);
            File.WriteAllText(path, _cached);
        }
        catch
        {
            /* in-memory still stable for this session */
        }
        return _cached;
    }

    private static string ComputeDeterministicId()
    {
        var guid = ReadMachineGuid() ?? "no-guid";
        var raw = $"{Hostname.Trim().ToUpperInvariant()}|{guid}|{WindowsUser.Trim().ToUpperInvariant()}";
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw))).ToLowerInvariant();
        return hash[..32];
    }

    private static string? ReadMachineGuid()
    {
        try
        {
            using var key = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(
                @"SOFTWARE\Microsoft\Cryptography");
            var v = key?.GetValue("MachineGuid")?.ToString()?.Trim();
            return string.IsNullOrEmpty(v) ? null : v;
        }
        catch
        {
            return null;
        }
    }
}
