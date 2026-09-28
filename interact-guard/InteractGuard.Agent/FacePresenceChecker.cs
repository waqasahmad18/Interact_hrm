using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;

namespace InteractGuard;

/// <summary>
/// Silent face check via Chrome/Edge --app window — same engine path as clock/break.
/// WebView2 often returned garbage 0% embeddings; Chrome matches FaceVerifyModal reliability.
/// </summary>
public static class FacePresenceChecker
{
    private static readonly HttpClient Http = CreateHttp();

    private static HttpClient CreateHttp()
    {
        var handler = new HttpClientHandler
        {
            ServerCertificateCustomValidationCallback =
                HttpClientHandler.DangerousAcceptAnyServerCertificateValidator,
        };
        return new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(60) };
    }

    public sealed class FaceCheckResult
    {
        public bool CameraOk { get; init; }
        public bool AtSeat { get; init; }
        public string? Code { get; init; }
        public string? Error { get; init; }
        public double? Similarity { get; init; }
    }

    public static async Task<FaceCheckResult> VerifyAsync(
        string hrmBaseUrl,
        string employeeId,
        string? employeeName = null,
        int timeoutSeconds = 55)
    {
        if (AppSettings.IsRunningAsLocalSystem())
        {
            return new FaceCheckResult
            {
                CameraOk = false,
                AtSeat = false,
                Code = "error",
                Error = "Agent must run in user session",
            };
        }

        var baseUrl = (hrmBaseUrl ?? "").TrimEnd('/');
        employeeId = (employeeId ?? "").Trim();
        if (string.IsNullOrEmpty(employeeId) || string.IsNullOrEmpty(baseUrl))
        {
            return new FaceCheckResult
            {
                CameraOk = false,
                AtSeat = false,
                Code = "error",
                Error = "Missing HRM URL or employee id",
            };
        }

        string checkId;
        try
        {
            var createBody = JsonSerializer.Serialize(new { employee_id = employeeId });
            using var createReq = new HttpRequestMessage(
                HttpMethod.Post,
                $"{baseUrl}/api/biometric/presence-session")
            {
                Content = new StringContent(createBody, Encoding.UTF8, "application/json"),
            };
            using var createRes = await Http.SendAsync(createReq).ConfigureAwait(false);
            var createJson = await createRes.Content.ReadAsStringAsync().ConfigureAwait(false);
            using var createDoc = JsonDocument.Parse(createJson);
            if (!createDoc.RootElement.TryGetProperty("check_id", out var idEl))
            {
                return new FaceCheckResult
                {
                    CameraOk = false,
                    AtSeat = false,
                    Code = "error",
                    Error = "Could not create presence session",
                };
            }
            checkId = idEl.GetString() ?? "";
        }
        catch (Exception ex)
        {
            return new FaceCheckResult
            {
                CameraOk = false,
                AtSeat = false,
                Code = "error",
                Error = $"HRM unreachable: {ex.Message}",
            };
        }

        if (string.IsNullOrEmpty(checkId))
        {
            return new FaceCheckResult
            {
                CameraOk = false,
                AtSeat = false,
                Code = "error",
                Error = "Empty check_id",
            };
        }

        var pageUrl =
            $"{baseUrl}/presence-silent?employeeId={Uri.EscapeDataString(employeeId)}" +
            $"&checkId={Uri.EscapeDataString(checkId)}" +
            $"&source=interact-guard" +
            (string.IsNullOrWhiteSpace(employeeName)
                ? ""
                : $"&employeeName={Uri.EscapeDataString(employeeName)}");

        var browser = FindBrowser();
        if (browser == null)
        {
            return new FaceCheckResult
            {
                CameraOk = false,
                AtSeat = false,
                Code = "error",
                Error = "Chrome/Edge not found — required for face check (same as break)",
            };
        }

        var userData = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "InteractGuard",
            "ChromeProfile");
        Directory.CreateDirectory(userData);

        Process? proc = null;
        try
        {
            var work = System.Windows.Forms.Screen.PrimaryScreen?.WorkingArea
                       ?? new System.Drawing.Rectangle(0, 0, 1280, 720);
            var left = Math.Max(0, work.Right - 460);
            var top = Math.Max(0, work.Bottom - 400);

            var args =
                $"--user-data-dir=\"{userData}\" " +
                $"--window-size=420,360 " +
                $"--window-position={left},{top} " +
                "--disable-features=TranslateUI " +
                "--no-first-run --no-default-browser-check " +
                "--ignore-certificate-errors --allow-insecure-localhost " +
                $"--app=\"{pageUrl}\"";

            proc = Process.Start(new ProcessStartInfo
            {
                FileName = browser,
                Arguments = args,
                UseShellExecute = false,
                CreateNoWindow = true,
            });

            var deadline = DateTime.UtcNow.AddSeconds(timeoutSeconds);
            while (DateTime.UtcNow < deadline)
            {
                await Task.Delay(700).ConfigureAwait(false);
                try
                {
                    using var pollRes = await Http.GetAsync(
                            $"{baseUrl}/api/biometric/presence-session?check_id={Uri.EscapeDataString(checkId)}")
                        .ConfigureAwait(false);
                    var pollJson = await pollRes.Content.ReadAsStringAsync().ConfigureAwait(false);
                    using var pollDoc = JsonDocument.Parse(pollJson);
                    var root = pollDoc.RootElement;
                    if (root.TryGetProperty("pending", out var pending) && pending.GetBoolean())
                        continue;
                    if (root.TryGetProperty("result", out var resultEl))
                    {
                        double? sim = null;
                        if (resultEl.TryGetProperty("similarity", out var s) &&
                            s.ValueKind == JsonValueKind.Number)
                            sim = s.GetDouble();

                        return new FaceCheckResult
                        {
                            CameraOk = resultEl.TryGetProperty("cameraOk", out var c) && c.GetBoolean(),
                            AtSeat = resultEl.TryGetProperty("atSeat", out var a) && a.GetBoolean(),
                            Code = resultEl.TryGetProperty("code", out var code) ? code.GetString() : null,
                            Error = resultEl.TryGetProperty("error", out var err) &&
                                    err.ValueKind is not JsonValueKind.Null and not JsonValueKind.Undefined
                                ? err.GetString()
                                : null,
                            Similarity = sim,
                        };
                    }
                }
                catch
                {
                    /* retry poll */
                }
            }

            return new FaceCheckResult
            {
                CameraOk = false,
                AtSeat = false,
                Code = "timeout",
                Error = "Face check timed out. Allow camera if Chrome prompts.",
            };
        }
        finally
        {
            try
            {
                if (proc is { HasExited: false })
                    proc.Kill(entireProcessTree: true);
            }
            catch { /* ignore */ }
            try { proc?.Dispose(); } catch { /* ignore */ }
        }
    }

    private static string? FindBrowser()
    {
        var candidates = new[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                @"Google\Chrome\Application\chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                @"Microsoft\Edge\Application\msedge.exe"),
        };
        return candidates.FirstOrDefault(File.Exists);
    }
}
