using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace InteractGuard;

public sealed class HeartbeatResult
{
    [JsonPropertyName("success")]
    public bool Success { get; set; }

    [JsonPropertyName("assigned_employee_id")]
    public string? AssignedEmployeeId { get; set; }

    [JsonPropertyName("assigned_employee_name")]
    public string? AssignedEmployeeName { get; set; }

    [JsonPropertyName("pseudonym")]
    public string? Pseudonym { get; set; }

    /// <summary>Admin remote: pause | resume | restart | exit | on</summary>
    [JsonPropertyName("command")]
    public string? Command { get; set; }

    [JsonPropertyName("admin_enabled")]
    public bool? AdminEnabled { get; set; }

    [JsonPropertyName("idle_seconds")]
    public int? IdleSeconds { get; set; }

    [JsonPropertyName("recheck_while_idle_seconds")]
    public int? RecheckWhileIdleSeconds { get; set; }

    [JsonPropertyName("exit_password")]
    public string? ExitPassword { get; set; }

    /// <summary>Global Presence/Idle master switch from admin settings.</summary>
    [JsonPropertyName("presence_enabled")]
    public bool? PresenceEnabled { get; set; }

    /// <summary>Global camera face verification toggle — when false, no face checks.</summary>
    [JsonPropertyName("camera_verification_enabled")]
    public bool? CameraVerificationEnabled { get; set; }
}

public sealed class HrmClient
{
    private readonly AppSettings _settings;
    private readonly HttpClient _http;

    public HrmClient(AppSettings settings)
    {
        _settings = settings;
        var handler = new HttpClientHandler
        {
            ServerCertificateCustomValidationCallback =
                HttpClientHandler.DangerousAcceptAnyServerCertificateValidator,
        };
        _http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(25) };
    }

    public async Task<HeartbeatResult?> HeartbeatAsync(CancellationToken ct = default)
    {
        try
        {
            var url =
                $"{_settings.HrmBaseUrl.TrimEnd('/')}/api/presence-agent/heartbeat?_={DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
            var payload = new
            {
                machine_id = MachineIdentity.GetOrCreate(),
                hostname = MachineIdentity.Hostname,
                windows_user = MachineIdentity.WindowsUser,
                hrm_base_url = (_settings.HrmBaseUrl ?? "").Trim(),
                local_employee_id = (_settings.EmployeeId ?? "").Trim(),
                agent_version = AppSettings.Version,
                agent_product = "InteractGuard",
            };
            using var res = await _http.PostAsJsonAsync(url, payload, ct).ConfigureAwait(false);
            if (!res.IsSuccessStatusCode) return null;
            var json = await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            return JsonSerializer.Deserialize<HeartbeatResult>(json);
        }
        catch
        {
            return null;
        }
    }

    /// <summary>
    /// Seat-absent auto ticket: employee name + pseudonym + HRM id.
    /// </summary>
    public async Task<bool> PostSeatAbsentTicketAsync(CancellationToken ct = default)
    {
        try
        {
            var url = $"{_settings.HrmBaseUrl.TrimEnd('/')}/api/presence/seat-absent-ticket";
            var payload = new
            {
                employee_id = _settings.EmployeeId,
                employee_name = _settings.EmployeeName,
                pseudonym = _settings.Pseudonym,
                machine_id = MachineIdentity.GetOrCreate(),
                hostname = MachineIdentity.Hostname,
                reason = "Employee not at seat; no break/meeting/restroom active",
                agent_product = "InteractGuard",
                detected_at = DateTimeOffset.Now.ToString("o"),
            };
            using var res = await _http.PostAsJsonAsync(url, payload, ct).ConfigureAwait(false);
            return res.IsSuccessStatusCode;
        }
        catch
        {
            return false;
        }
    }

    public async Task<bool?> CheckActiveBreakAsync(CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(_settings.EmployeeId)) return null;
        try
        {
            var url =
                $"{_settings.HrmBaseUrl.TrimEnd('/')}/api/presence/active-break?employeeId={Uri.EscapeDataString(_settings.EmployeeId)}";
            using var res = await _http.GetAsync(url, ct).ConfigureAwait(false);
            if (!res.IsSuccessStatusCode) return null;
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
            if (doc.RootElement.TryGetProperty("active", out var a))
                return a.GetBoolean();
            return false;
        }
        catch
        {
            return null;
        }
    }

    /// <summary>Opens HRM silent face page; returns true on match (best-effort via query callback later).</summary>
    public string BuildPresenceSilentUrl()
    {
        var id = Uri.EscapeDataString(_settings.EmployeeId ?? "");
        return $"{_settings.HrmBaseUrl.TrimEnd('/')}/presence-silent?employeeId={id}&source=interact-guard";
    }
}
