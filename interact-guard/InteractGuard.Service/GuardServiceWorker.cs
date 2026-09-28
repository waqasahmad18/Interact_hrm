using System.Diagnostics;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace InteractGuard.Service;

/// <summary>
/// Windows service stays registered for auto-start policy, but must NOT launch
/// Watchdog/Agent in Session 0 (SYSTEM). That made WebView2 use
/// C:\Windows\system32\config\systemprofile\... and fail.
/// Agent + Watchdog start via HKLM Run at interactive user logon.
/// </summary>
public sealed class GuardServiceWorker : BackgroundService
{
    private readonly ILogger<GuardServiceWorker> _log;

    public GuardServiceWorker(ILogger<GuardServiceWorker> log) => _log = log;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _log.LogInformation(
            "Interact Guard service running (no UI processes in Session 0). " +
            "Agent starts from user logon Run key.");

        while (!stoppingToken.IsCancellationRequested)
        {
            // Intentionally do not Process.Start Watchdog/Agent here.
            await Task.Delay(TimeSpan.FromMinutes(5), stoppingToken).ConfigureAwait(false);
        }
    }
}
