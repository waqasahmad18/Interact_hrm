using System.Diagnostics;
using System.Windows.Threading;
using Application = System.Windows.Application;

namespace InteractGuard;

/// <summary>
/// Core loop: heartbeat always (shows in Admin after install).
/// Face / seat monitoring only when AdminEnabled == true.
/// </summary>
public sealed class GuardController : IDisposable
{
    private readonly AppSettings _settings;
    private readonly HrmClient _hrm;
    private readonly LocalBindServer _bindServer;
    private readonly CancellationTokenSource _cts = new();
    private DispatcherTimer? _pollTimer;
    private DateTime _lastFaceCheckUtc = DateTime.MinValue;
    private DateTime _lastTicketUtc = DateTime.MinValue;
    private bool _faceInProgress;

    public event Action<string>? StatusChanged;
    /// <summary>title, body, success — tray balloon + on-screen toast.</summary>
    public event Action<string, string, bool>? NotifyUser;

    public GuardController(AppSettings settings)
    {
        _settings = settings;
        _hrm = new HrmClient(settings);
        _bindServer = new LocalBindServer(settings);
        _bindServer.BoundChanged += () =>
        {
            SetStatus($"Bound: {_settings.EmployeeName} (ID {_settings.EmployeeId})");
            _ = _hrm.HeartbeatAsync();
        };
    }

    public async Task StartAsync()
    {
        _bindServer.Start();
        SetStatus(
            !string.IsNullOrWhiteSpace(_settings.EmployeeId)
                ? (_settings.AdminEnabled
                    ? "Armed — waiting for idle"
                    : $"Bound {_settings.EmployeeName} — waiting for Admin ON")
                : "Installed — open Employee Dashboard once to auto-bind");
        _ = HeartbeatLoopAsync(_cts.Token);

        _pollTimer = new DispatcherTimer
        {
            Interval = TimeSpan.FromSeconds(Math.Max(1, _settings.PollIntervalSeconds)),
        };
        _pollTimer.Tick += async (_, _) => await OnPollAsync();
        _pollTimer.Start();
        await Task.CompletedTask;
    }

    private async Task HeartbeatLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var hb = await _hrm.HeartbeatAsync(ct).ConfigureAwait(false);
                ApplyHeartbeat(hb);
            }
            catch
            {
                /* keep running */
            }

            try
            {
                await Task.Delay(TimeSpan.FromSeconds(20), ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    private void ApplyHeartbeat(HeartbeatResult? hb)
    {
        if (hb == null) return;

        if (!string.IsNullOrWhiteSpace(hb.AssignedEmployeeId))
            _settings.EmployeeId = hb.AssignedEmployeeId.Trim();
        if (!string.IsNullOrWhiteSpace(hb.AssignedEmployeeName))
            _settings.EmployeeName = hb.AssignedEmployeeName.Trim();
        if (!string.IsNullOrWhiteSpace(hb.Pseudonym))
            _settings.Pseudonym = hb.Pseudonym.Trim();
        if (hb.AdminEnabled.HasValue)
            _settings.AdminEnabled = hb.AdminEnabled.Value;
        if (hb.PresenceEnabled.HasValue)
            _settings.PresenceMonitoringEnabled = hb.PresenceEnabled.Value;
        if (hb.CameraVerificationEnabled.HasValue)
            _settings.CameraVerificationEnabled = hb.CameraVerificationEnabled.Value;
        if (hb.IdleSeconds is > 0)
            _settings.IdleSecondsBeforeCheck = hb.IdleSeconds.Value;
        if (hb.RecheckWhileIdleSeconds is > 0)
            _settings.RecheckWhileIdleSeconds = hb.RecheckWhileIdleSeconds.Value;
        if (!string.IsNullOrWhiteSpace(hb.ExitPassword))
            _settings.AdminExitPassword = hb.ExitPassword!;

        _settings.Save();

        var cmd = (hb.Command ?? "").Trim().ToLowerInvariant();
        if (cmd == "pause")
        {
            _settings.AdminEnabled = false;
            _settings.Save();
            SetStatus("Paused by Admin (Stop)");
        }
        else if (cmd is "resume" or "on" or "start")
        {
            _settings.AdminEnabled = true;
            _settings.Save();
            SetStatus("Armed — waiting for idle");
        }
        else if (cmd == "restart")
        {
            RestartSelf();
        }
        // "exit" ignored for Guard — watchdog would restart; use Stop (pause) instead

        if (!_settings.PresenceMonitoringEnabled)
            SetStatus("Presence monitoring OFF (admin settings)");
        else if (!_settings.CameraVerificationEnabled)
            SetStatus("Camera verification OFF — no face checks");
        else if (!_settings.AdminEnabled)
            SetStatus("Installed — waiting for Admin Start");
    }

    private bool MonitoringArmed =>
        _settings.AdminEnabled &&
        _settings.PresenceMonitoringEnabled &&
        _settings.CameraVerificationEnabled;

    private async Task OnPollAsync()
    {
        if (!MonitoringArmed || _faceInProgress) return;
        if (string.IsNullOrWhiteSpace(_settings.EmployeeId))
        {
            SetStatus("Waiting for HRM employee assignment");
            return;
        }

        var idle = IdleDetector.GetIdleDuration();
        if (idle.TotalSeconds < _settings.IdleSecondsBeforeCheck)
        {
            SetStatus($"Active (idle {idle.TotalSeconds:0}s)");
            return;
        }

        var sinceCheck = (DateTime.UtcNow - _lastFaceCheckUtc).TotalSeconds;
        if (sinceCheck < _settings.RecheckWhileIdleSeconds) return;

        _faceInProgress = true;
        try
        {
            SetStatus("Idle — face verification…");
            var check = await FacePresenceChecker.VerifyAsync(
                    _settings.HrmBaseUrl,
                    _settings.EmployeeId,
                    _settings.EmployeeName)
                .ConfigureAwait(true);
            _lastFaceCheckUtc = DateTime.UtcNow;

            if (check.AtSeat)
            {
                var pct = check.Similarity is >= 0
                    ? $" ({Math.Round(check.Similarity.Value * 100)}%)"
                    : "";
                SetStatus("Seated verified");
                Notify(
                    "Verification successful",
                    $"You are at your seat. Presence check passed{pct}.",
                    success: true);
                return;
            }

            // Camera/model failure — do not treat as seat-absent, no ticket
            if (!check.CameraOk ||
                check.Code is "error" or "timeout" or "bad_frame")
            {
                SetStatus($"Face check issue: {check.Code ?? "error"}");
                Notify(
                    "Face check could not complete",
                    check.Error ?? "Camera/model issue — will retry. No ticket sent.",
                    success: false);
                return;
            }

            var onBreak = await _hrm.CheckActiveBreakAsync().ConfigureAwait(true);
            if (onBreak == true)
            {
                SetStatus("Away — break/meeting active");
                Notify(
                    "Not at seat — on break",
                    "Face did not match, but an active break/meeting was found — no ticket sent.",
                    success: false);
                return;
            }

            // Throttle tickets: once per 15 minutes
            if ((DateTime.UtcNow - _lastTicketUtc).TotalMinutes < 15)
            {
                SetStatus("Not at seat (ticket recently sent)");
                Notify(
                    "Verification unsuccessful",
                    "You were not at your seat. A ticket was already sent to HR recently.",
                    success: false);
                return;
            }

            var ok = await _hrm.PostSeatAbsentTicketAsync().ConfigureAwait(true);
            _lastTicketUtc = DateTime.UtcNow;
            if (ok)
            {
                SetStatus("Ticket sent: not at seat");
                Notify(
                    "Verification unsuccessful — ticket sent",
                    "You were not at your seat. A seat-absent ticket has been sent to HR.",
                    success: false);
            }
            else
            {
                SetStatus("Not at seat — ticket API failed (queued later)");
                Notify(
                    "Verification unsuccessful",
                    "You were not at your seat. Ticket to HR failed — will retry later.",
                    success: false);
            }
        }
        finally
        {
            _faceInProgress = false;
        }
    }

    private void SetStatus(string s) => StatusChanged?.Invoke(s);

    private void Notify(string title, string body, bool success)
    {
        try { NotifyUser?.Invoke(title, body, success); } catch { /* ignore */ }
        ResultToast.Show(title, body, success);
    }

    private static void RestartSelf()
    {
        try
        {
            var exe = Environment.ProcessPath;
            if (!string.IsNullOrEmpty(exe))
                Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true });
            System.Windows.Application.Current?.Shutdown();
        }
        catch { /* ignore */ }
    }

    public void Dispose()
    {
        _pollTimer?.Stop();
        _cts.Cancel();
        _cts.Dispose();
        _bindServer.Dispose();
    }
}
