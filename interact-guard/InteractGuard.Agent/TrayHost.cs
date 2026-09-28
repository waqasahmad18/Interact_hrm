using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
using Application = System.Windows.Application;

namespace InteractGuard;

public sealed class TrayHost : IDisposable
{
    private readonly AppSettings _settings;
    private readonly GuardController _controller;
    private readonly NotifyIcon _icon;
    private string _status = "Starting…";

    public TrayHost(AppSettings settings, GuardController controller)
    {
        _settings = settings;
        _controller = controller;
        _controller.StatusChanged += s =>
        {
            _status = s;
            try { _icon.Text = Truncate($"Interact Guard — {s}"); } catch { /* ignore */ }
        };

        _icon = new NotifyIcon
        {
            Text = "Interact Guard",
            Visible = true,
            Icon = LoadAppIcon(),
            ContextMenuStrip = BuildMenu(),
        };

        _controller.NotifyUser += (title, body, success) =>
        {
            try
            {
                _icon.BalloonTipTitle = title;
                _icon.BalloonTipText = body;
                _icon.BalloonTipIcon = success ? ToolTipIcon.Info : ToolTipIcon.Warning;
                _icon.ShowBalloonTip(6000);
            }
            catch
            {
                /* ignore */
            }
        };
    }

    private static Icon LoadAppIcon()
    {
        try
        {
            var exe = Environment.ProcessPath;
            if (!string.IsNullOrEmpty(exe) && File.Exists(exe))
                return Icon.ExtractAssociatedIcon(exe) ?? SystemIcons.Application;

            var beside = Path.Combine(AppContext.BaseDirectory, "InteractGuard.ico");
            if (File.Exists(beside))
                return new Icon(beside);
        }
        catch
        {
            /* fallback */
        }
        return SystemIcons.Application;
    }

    public void Show() { /* tray only */ }

    private ContextMenuStrip BuildMenu()
    {
        var menu = new ContextMenuStrip();
        menu.Items.Add("Status", null, (_, _) =>
            MessageBox.Show(_status, "Interact Guard", MessageBoxButtons.OK, MessageBoxIcon.Information));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Use Staging (10.6)", null, (_, _) =>
        {
            _settings.HrmBaseUrl = "https://192.168.10.6:8443";
            _settings.Save();
        });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Exit (Admin password)…", null, (_, _) => TryExit());
        return menu;
    }

    private void TryExit()
    {
        var pwd = SimplePrompt.Ask("Exit Interact Guard", "Admin password", "");
        if (pwd != _settings.AdminExitPassword)
        {
            MessageBox.Show("Incorrect password.", "Interact Guard", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        Application.Current?.Shutdown();
    }

    private static string Truncate(string s) => s.Length <= 60 ? s : s[..57] + "…";

    public void Dispose()
    {
        _icon.Visible = false;
        _icon.Dispose();
    }
}
