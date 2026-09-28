using System.IO;
using System.Windows;
using Application = System.Windows.Application;

namespace InteractGuard;

public partial class App : Application
{
    private TrayHost? _tray;
    private GuardController? _controller;
    private Mutex? _singleInstance;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        // Agent must run in interactive user session (camera + WebView2)
        if (AppSettings.IsRunningAsLocalSystem())
        {
            Shutdown();
            return;
        }

        AppSettings.EnsureWritableFolders();

        _singleInstance = new Mutex(true, @"Global\InteractGuard.Agent.SingleInstance", out var created);
        if (!created)
        {
            Shutdown();
            return;
        }

        var settings = AppSettings.Load();
        _controller = new GuardController(settings);
        _tray = new TrayHost(settings, _controller);
        _tray.Show();

        // One-time tray/toast: app is installed on this PC
        TryShowInstalledNotice();

        // Start watchdog sibling if missing
        WatchdogLauncher.EnsureRunning();

        _ = _controller.StartAsync();
    }

    private static void TryShowInstalledNotice()
    {
        try
        {
            var marker = Path.Combine(AppSettings.DataDir, "installed-notice.shown");
            if (File.Exists(marker)) return;
            Directory.CreateDirectory(AppSettings.DataDir);
            ResultToast.Show(
                "Interact Guard installed",
                "App is installed on this system and running in the tray. Admin must click Start before idle face checks begin.",
                success: true);
            File.WriteAllText(marker, DateTime.UtcNow.ToString("o"));
        }
        catch
        {
            /* ignore */
        }
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _controller?.Dispose();
        _tray?.Dispose();
        _singleInstance?.ReleaseMutex();
        _singleInstance?.Dispose();
        base.OnExit(e);
    }
}
