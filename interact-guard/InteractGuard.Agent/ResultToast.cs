using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using Application = System.Windows.Application;
using Window = System.Windows.Window;
using Color = System.Windows.Media.Color;
using Brushes = System.Windows.Media.Brushes;

namespace InteractGuard;

/// <summary>
/// Non-blocking on-screen toast after silent face check (camera stays hidden).
/// </summary>
public static class ResultToast
{
    public static void Show(string title, string message, bool success)
    {
        try
        {
            var dispatcher = Application.Current?.Dispatcher;
            if (dispatcher == null) return;

            _ = dispatcher.InvokeAsync(() =>
            {
                var accent = success
                    ? Color.FromRgb(0x16, 0xA3, 0x4A)
                    : Color.FromRgb(0xDC, 0x26, 0x26);

                var root = new Border
                {
                    Background = new SolidColorBrush(Color.FromRgb(0x0F, 0x17, 0x2A)),
                    BorderBrush = new SolidColorBrush(accent),
                    BorderThickness = new Thickness(0, 0, 0, 4),
                    Padding = new Thickness(20, 16, 20, 16),
                    Child = new StackPanel
                    {
                        Children =
                        {
                            new TextBlock
                            {
                                Text = title,
                                FontSize = 15,
                                FontWeight = FontWeights.SemiBold,
                                Foreground = new SolidColorBrush(accent),
                                Margin = new Thickness(0, 0, 0, 6),
                            },
                            new TextBlock
                            {
                                Text = message,
                                FontSize = 13,
                                Foreground = Brushes.White,
                                TextWrapping = TextWrapping.Wrap,
                            },
                        },
                    },
                };

                var win = new Window
                {
                    Title = "Interact Guard",
                    Width = 380,
                    SizeToContent = SizeToContent.Height,
                    WindowStartupLocation = WindowStartupLocation.Manual,
                    Topmost = true,
                    ShowInTaskbar = false,
                    ResizeMode = ResizeMode.NoResize,
                    WindowStyle = WindowStyle.None,
                    AllowsTransparency = true,
                    Background = Brushes.Transparent,
                    Content = root,
                    ShowActivated = true,
                };

                win.Loaded += (_, _) =>
                {
                    var work = SystemParameters.WorkArea;
                    win.Left = work.Right - win.ActualWidth - 24;
                    win.Top = work.Bottom - win.ActualHeight - 24;
                };

                win.Show();

                var closer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(7) };
                closer.Tick += (_, _) =>
                {
                    closer.Stop();
                    try { win.Close(); } catch { /* ignore */ }
                };
                closer.Start();
            });
        }
        catch
        {
            /* never break face loop */
        }
    }
}
