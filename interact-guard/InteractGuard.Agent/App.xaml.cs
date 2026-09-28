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

        // Start watchdog sibling if missing
        WatchdogLauncher.EnsureRunning();

        _ = _controller.StartAsync();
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
