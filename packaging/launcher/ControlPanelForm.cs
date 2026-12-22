using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace MyPhotoMapLauncher
{
    internal static class DpiHelper
    {
        [DllImport("user32.dll")]
        private static extern uint GetDpiForWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        private static extern uint GetDpiForSystem();

        public static float GetScale(Control c)
        {
            try
            {
                if (c != null && c.IsHandleCreated)
                {
                    uint d = GetDpiForWindow(c.Handle);
                    if (d > 0) return d / 96f;
                }
            }
            catch { }
            try
            {
                uint sd = GetDpiForSystem();
                if (sd > 0) return sd / 96f;
            }
            catch { }
            try
            {
                using (Graphics g = c.CreateGraphics())
                {
                    if (g.DpiX > 0) return g.DpiX / 96f;
                }
            }
            catch { }
            return 1f;
        }

        public static int Scale(int px, float factor)
        {
            return (int)Math.Round(px * factor);
        }
    }

    internal sealed class UpdateDialogForm : Form
    {
        private readonly UpdateCheckResult _info;
        private readonly Updater _updater;
        private readonly ServerManager _server;
        private readonly Logger _logger;
        private readonly ProgressBar _progressBar;
        private readonly Label _progressLabel;
        private readonly Button _cancelBtn;
        private readonly Button _actionBtn;
        private bool _busy;

        public bool UpdateSucceeded { get; private set; }

        public UpdateDialogForm(UpdateCheckResult info, Updater updater, ServerManager server, Logger logger, Icon icon)
        {
            _info = info;
            _updater = updater;
            _server = server;
            _logger = logger;

            float f = DpiHelper.GetScale(this);
            Func<int, int> S = delegate(int v) { return DpiHelper.Scale(v, f); };

            Text = "发现新版本 " + info.LatestVersion;
            Icon = icon;
            StartPosition = FormStartPosition.CenterParent;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            ShowInTaskbar = false;
            BackColor = Color.White;
            AutoScaleMode = AutoScaleMode.None;
            Font = new Font("Microsoft YaHei UI", 9.5f);
            ClientSize = new Size(S(410), S(info.RequiresFullInstaller ? 300 : 284));

            int pad = S(20);
            int y = S(18);

            Label title = new Label();
            title.Text = "发现新版本 " + info.LatestVersion;
            title.Font = new Font("Microsoft YaHei UI", 12f, FontStyle.Bold);
            title.ForeColor = Color.FromArgb(27, 27, 27);
            title.AutoSize = true;
            title.Location = new Point(pad, y);
            Controls.Add(title);
            y += S(34);

            if (info.RequiresFullInstaller)
            {
                Label warn = new Label();
                warn.Text = "此版本更新了底层组件，需下载完整安装包更新。";
                if (!string.IsNullOrEmpty(info.IncompatibleReason))
                    warn.Text += "\r\n" + info.IncompatibleReason;
                warn.ForeColor = Color.FromArgb(145, 75, 0);
                warn.BackColor = Color.FromArgb(255, 246, 232);
                warn.Location = new Point(pad, y);
                warn.Size = new Size(ClientSize.Width - pad * 2, S(48));
                warn.Padding = new Padding(S(8), S(7), S(8), S(6));
                Controls.Add(warn);
                y += S(58);
            }

            Label notesTitle = new Label();
            notesTitle.Text = "更新内容：";
            notesTitle.Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold);
            notesTitle.ForeColor = Color.FromArgb(40, 40, 40);
            notesTitle.AutoSize = true;
            notesTitle.Location = new Point(pad, y);
            Controls.Add(notesTitle);
            y += S(24);

            TextBox notesBox = new TextBox();
            notesBox.Multiline = true;
            notesBox.ReadOnly = true;
            notesBox.BorderStyle = BorderStyle.FixedSingle;
            notesBox.BackColor = Color.FromArgb(248, 248, 249);
            notesBox.ForeColor = Color.FromArgb(51, 51, 51);
            notesBox.ScrollBars = ScrollBars.Vertical;
            notesBox.Location = new Point(pad, y);
            notesBox.Size = new Size(ClientSize.Width - pad * 2, S(info.RequiresFullInstaller ? 82 : 102));
            if (info.Notes != null && info.Notes.Count > 0)
            {
                string[] lines = new string[info.Notes.Count];
                for (int i = 0; i < info.Notes.Count; i++) lines[i] = "• " + info.Notes[i];
                notesBox.Text = string.Join("\r\n", lines);
            }
            else
            {
                notesBox.Text = "• 常规改进与问题修复";
            }
            notesBox.SelectionLength = 0;
            Controls.Add(notesBox);
            y += notesBox.Height + S(12);

            _progressBar = new ProgressBar();
            _progressBar.Location = new Point(pad, y);
            _progressBar.Size = new Size(ClientSize.Width - pad * 2, S(10));
            _progressBar.Minimum = 0;
            _progressBar.Maximum = 100;
            _progressBar.Visible = false;
            Controls.Add(_progressBar);
            y += S(14);

            _progressLabel = new Label();
            _progressLabel.Location = new Point(pad, y);
            _progressLabel.Size = new Size(ClientSize.Width - pad * 2, S(34));
            _progressLabel.ForeColor = Color.FromArgb(107, 107, 107);
            _progressLabel.Font = new Font("Microsoft YaHei UI", 8.5f);
            Controls.Add(_progressLabel);

            int btnY = ClientSize.Height - S(48);
            _actionBtn = new Button();
            _actionBtn.Text = info.RequiresFullInstaller ? "打开下载页" : "更新";
            _actionBtn.FlatStyle = FlatStyle.Flat;
            _actionBtn.FlatAppearance.BorderSize = 0;
            _actionBtn.BackColor = Color.FromArgb(47, 125, 79);
            _actionBtn.ForeColor = Color.White;
            _actionBtn.Size = new Size(S(info.RequiresFullInstaller ? 112 : 84), S(32));
            _actionBtn.Location = new Point(ClientSize.Width - pad - _actionBtn.Width, btnY);
            _actionBtn.Cursor = Cursors.Hand;
            _actionBtn.Click += OnActionClick;
            Controls.Add(_actionBtn);

            _cancelBtn = new Button();
            _cancelBtn.Text = "取消";
            _cancelBtn.FlatStyle = FlatStyle.Flat;
            _cancelBtn.FlatAppearance.BorderSize = 0;
            _cancelBtn.BackColor = Color.FromArgb(236, 236, 238);
            _cancelBtn.ForeColor = Color.FromArgb(27, 27, 27);
            _cancelBtn.Size = new Size(S(80), S(32));
            _cancelBtn.Location = new Point(_actionBtn.Left - S(10) - _cancelBtn.Width, btnY);
            _cancelBtn.Cursor = Cursors.Hand;
            _cancelBtn.Click += delegate { if (!_busy) Close(); };
            Controls.Add(_cancelBtn);

            CancelButton = _cancelBtn;
            FormClosing += delegate(object sender, FormClosingEventArgs e)
            {
                if (_busy) e.Cancel = true;
            };
        }

        private void OnActionClick(object sender, EventArgs e)
        {
            if (_info.RequiresFullInstaller)
            {
                BrowserLauncher.OpenUrl(_info.InstallerPageUrl, _logger);
                Close();
                return;
            }
            if (_busy) return;
            _busy = true;
            _actionBtn.Enabled = false;
            _cancelBtn.Enabled = false;
            _progressBar.Visible = true;
            _progressBar.Value = 0;
            _progressLabel.ForeColor = Color.FromArgb(107, 107, 107);
            _progressLabel.Text = "正在准备更新…";

            ThreadPool.QueueUserWorkItem(delegate
            {
                UpdateApplyResult r = _updater.ApplyUpdate(_info, _server, delegate(int pct, string text)
                {
                    if (IsDisposed) return;
                    try
                    {
                        BeginInvoke((MethodInvoker)delegate
                        {
                            _progressBar.Value = Math.Max(0, Math.Min(100, pct));
                            _progressLabel.Text = text;
                        });
                    }
                    catch { }
                });

                if (IsDisposed) return;
                try
                {
                    BeginInvoke((MethodInvoker)delegate
                    {
                        _busy = false;
                        _cancelBtn.Enabled = true;
                        if (r.Ok)
                        {
                            UpdateSucceeded = true;
                            DialogResult = DialogResult.OK;
                            Close();
                        }
                        else
                        {
                            _actionBtn.Enabled = true;
                            _progressLabel.ForeColor = Color.FromArgb(192, 57, 43);
                            _progressLabel.Text = r.RolledBack
                                ? string.Format("更新失败，已退回 {0}：{1}", r.OldVersion, r.Error)
                                : "更新失败：" + r.Error;
                        }
                    });
                }
                catch { }
            });
        }
    }

    internal sealed class StatusDot : Control
    {
        private Color _dotColor = Color.FromArgb(34, 163, 90);

        public StatusDot()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
        }

        public Color DotColor
        {
            get { return _dotColor; }
            set { _dotColor = value; Invalidate(); }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (SolidBrush b = new SolidBrush(_dotColor))
            {
                e.Graphics.FillEllipse(b, 1, 1, Width - 3, Height - 3);
            }
        }
    }

    internal sealed class ControlPanelForm : Form
    {
        private readonly LauncherConfig _config;
        private readonly LauncherOptions _options;
        private readonly Logger _logger;
        private readonly ServerManager _server;
        private readonly Updater _updater;
        private readonly Icon _appIcon;
        private readonly NotifyIcon _trayIcon;
        private readonly ContextMenuStrip _trayMenu;
        private readonly System.Windows.Forms.Timer _singleClickTimer;

        private readonly StatusDot _statusDot;
        private readonly Label _statusLabel;
        private readonly Button _openAppBtn;
        private readonly Label _addrLabel;
        private readonly Label _dataPathLabel;
        private readonly Label _versionLabel;
        private readonly Label _updateMsgLabel;
        private readonly Button _checkUpdateBtn;
        private readonly CheckBox _autoStartCheck;
        private readonly CheckBox _openOnStartCheck;
        private readonly RadioButton _openInWindowRadio;
        private readonly RadioButton _openInBrowserRadio;
        private readonly ToolTip _toolTip;
        private readonly Button _restartBtn;
        private readonly Button _logsBtn;
        private readonly Button _exitBtn;

        private UpdateCheckResult _pendingUpdate;
        private bool _checkingUpdate;
        private bool _exiting;
        private bool _suppressAutoCheckSave;

        public ControlPanelForm(LauncherConfig config, LauncherOptions options, Logger logger, ServerManager server, Updater updater)
        {
            _config = config;
            _options = options;
            _logger = logger;
            _server = server;
            _updater = updater;

            try
            {
                _appIcon = Icon.ExtractAssociatedIcon(_config.ExePath);
            }
            catch
            {
                _appIcon = SystemIcons.Application;
            }

            float f = DpiHelper.GetScale(this);
            Func<int, int> S = delegate(int v) { return DpiHelper.Scale(v, f); };

            Text = "MyPhotoMap";
            Icon = _appIcon;
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            BackColor = Color.White;
            ForeColor = Color.FromArgb(27, 27, 27);
            AutoScaleMode = AutoScaleMode.None;
            Font = new Font("Microsoft YaHei UI", 9.5f);
            ClientSize = new Size(S(520), S(406));

            int pad = S(22);
            int innerW = ClientSize.Width - pad * 2;

            // 顶行：状态点 + 状态文本 + 打开 MyPhotoMap
            _statusDot = new StatusDot();
            _statusDot.Size = new Size(S(12), S(12));
            _statusDot.Location = new Point(pad, S(28));
            Controls.Add(_statusDot);

            _statusLabel = new Label();
            _statusLabel.Text = "正在启动…";
            _statusLabel.Font = new Font("Microsoft YaHei UI", 12.5f, FontStyle.Bold);
            _statusLabel.AutoSize = true;
            _statusLabel.Location = new Point(pad + S(19), S(21));
            Controls.Add(_statusLabel);

            _openAppBtn = MakeButton("打开 MyPhotoMap", Color.FromArgb(47, 125, 79), Color.White, S(156), S(36));
            _openAppBtn.Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold);
            _openAppBtn.Location = new Point(ClientSize.Width - pad - _openAppBtn.Width, S(16));
            _openAppBtn.Click += delegate { OpenApp(); };
            Controls.Add(_openAppBtn);

            _addrLabel = new Label();
            _addrLabel.Text = "地址：" + _server.BaseUrl;
            _addrLabel.Font = new Font("Microsoft YaHei UI", 9f);
            _addrLabel.ForeColor = Color.FromArgb(107, 107, 107);
            _addrLabel.Location = new Point(pad, S(57));
            _addrLabel.Size = new Size(innerW, S(22));
            _addrLabel.AutoEllipsis = true;
            _addrLabel.Cursor = Cursors.Hand;
            _addrLabel.Click += delegate { OpenApp(); };
            Controls.Add(_addrLabel);

            // 数据文件夹卡片（只读显示 + 打开文件夹，不提供修改位置）
            Panel dataCard = new Panel();
            dataCard.BackColor = Color.FromArgb(246, 246, 247);
            dataCard.Location = new Point(pad, S(92));
            dataCard.Size = new Size(innerW, S(108));
            Controls.Add(dataCard);

            Label dataTitle = new Label();
            dataTitle.Text = "数据文件夹";
            dataTitle.Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold);
            dataTitle.Location = new Point(S(16), S(13));
            dataTitle.AutoSize = true;
            dataCard.Controls.Add(dataTitle);

            Label dataDesc = new Label();
            dataDesc.Text = "数据库、缩略图和预览图存放在此，更新软件不会影响";
            dataDesc.Font = new Font("Microsoft YaHei UI", 8.5f);
            dataDesc.ForeColor = Color.FromArgb(107, 107, 107);
            dataDesc.Location = new Point(S(16), S(38));
            dataDesc.AutoSize = true;
            dataCard.Controls.Add(dataDesc);

            Panel pathBox = new Panel();
            pathBox.BackColor = Color.White;
            pathBox.BorderStyle = BorderStyle.FixedSingle;
            pathBox.Location = new Point(S(16), S(62));
            pathBox.Size = new Size(innerW - S(32), S(32));
            dataCard.Controls.Add(pathBox);

            Button openFolderBtn = MakeButton("打开文件夹", Color.FromArgb(236, 236, 238), Color.FromArgb(27, 27, 27), S(92), S(24));
            openFolderBtn.Font = new Font("Microsoft YaHei UI", 8.5f);
            openFolderBtn.Location = new Point(pathBox.Width - openFolderBtn.Width - S(5), S(3));
            openFolderBtn.Click += delegate { BrowserLauncher.OpenFolder(_config.DataDir, _logger); };
            pathBox.Controls.Add(openFolderBtn);

            _dataPathLabel = new Label();
            _dataPathLabel.Text = _config.DataDir;
            _dataPathLabel.Font = new Font("Consolas", 9f);
            _dataPathLabel.ForeColor = Color.FromArgb(27, 27, 27);
            _dataPathLabel.AutoEllipsis = true;
            _dataPathLabel.TextAlign = ContentAlignment.MiddleLeft;
            _dataPathLabel.Location = new Point(S(8), S(2));
            _dataPathLabel.Size = new Size(openFolderBtn.Left - S(14), S(26));
            pathBox.Controls.Add(_dataPathLabel);

            // 版本与检查更新卡片
            Panel verCard = new Panel();
            verCard.BackColor = Color.FromArgb(246, 246, 247);
            verCard.Location = new Point(pad, S(216));
            verCard.Size = new Size(innerW, S(50));
            Controls.Add(verCard);

            _versionLabel = new Label();
            _versionLabel.Text = "版本 " + _server.CurrentVersion;
            _versionLabel.Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold);
            _versionLabel.TextAlign = ContentAlignment.MiddleLeft;
            _versionLabel.Location = new Point(S(16), S(10));
            _versionLabel.Size = new Size(S(96), S(30));
            verCard.Controls.Add(_versionLabel);

            _checkUpdateBtn = MakeButton("检查更新", Color.FromArgb(236, 236, 238), Color.FromArgb(27, 27, 27), S(88), S(30));
            _checkUpdateBtn.Location = new Point(verCard.Width - _checkUpdateBtn.Width - S(14), S(10));
            _checkUpdateBtn.Click += OnCheckUpdateClick;
            verCard.Controls.Add(_checkUpdateBtn);

            _updateMsgLabel = new Label();
            _updateMsgLabel.Text = "";
            _updateMsgLabel.Font = new Font("Microsoft YaHei UI", 9f);
            _updateMsgLabel.ForeColor = Color.FromArgb(107, 107, 107);
            _updateMsgLabel.AutoEllipsis = true;
            _updateMsgLabel.TextAlign = ContentAlignment.MiddleLeft;
            _updateMsgLabel.Location = new Point(S(112), S(10));
            _updateMsgLabel.Size = new Size(_checkUpdateBtn.Left - S(120), S(30));
            verCard.Controls.Add(_updateMsgLabel);

            // 两个开关
            UserSettings settings = _config.LoadUserSettings();
            _suppressAutoCheckSave = true;

            _autoStartCheck = new CheckBox();
            _autoStartCheck.Text = "开机时启动";
            _autoStartCheck.AutoSize = true;
            _autoStartCheck.Location = new Point(pad, S(282));
            _autoStartCheck.Checked = _config.GetAutoStartEnabled();
            _autoStartCheck.CheckedChanged += OnAutoStartChanged;
            Controls.Add(_autoStartCheck);

            _openOnStartCheck = new CheckBox();
            _openOnStartCheck.Text = "启动后打开软件";
            _openOnStartCheck.AutoSize = true;
            _openOnStartCheck.Location = new Point(pad + S(132), S(282));
            _openOnStartCheck.Checked = settings.OpenBrowserOnStart;
            _openOnStartCheck.CheckedChanged += OnOpenOnStartChanged;
            Controls.Add(_openOnStartCheck);

            // 打开方式：放在单独的面板里，让两个单选互斥
            Panel openModeRow = new Panel();
            openModeRow.Location = new Point(pad, S(312));
            openModeRow.Size = new Size(innerW, S(26));
            Controls.Add(openModeRow);

            Label openModeLabel = new Label();
            openModeLabel.Text = "打开方式";
            openModeLabel.AutoSize = true;
            openModeLabel.Location = new Point(0, S(2));
            openModeRow.Controls.Add(openModeLabel);

            _openInWindowRadio = new RadioButton();
            _openInWindowRadio.Text = "独立窗口";
            _openInWindowRadio.AutoSize = true;
            _openInWindowRadio.Location = new Point(S(132), 0);
            _openInWindowRadio.Checked = !settings.UseDefaultBrowser;
            openModeRow.Controls.Add(_openInWindowRadio);

            _openInBrowserRadio = new RadioButton();
            _openInBrowserRadio.Text = "默认浏览器";
            _openInBrowserRadio.AutoSize = true;
            _openInBrowserRadio.Location = new Point(S(232), 0);
            _openInBrowserRadio.Checked = settings.UseDefaultBrowser;
            _openInBrowserRadio.CheckedChanged += OnOpenModeChanged;
            openModeRow.Controls.Add(_openInBrowserRadio);

            _toolTip = new ToolTip();
            _toolTip.SetToolTip(_openInWindowRadio, "用 Edge 打开，不显示地址栏和标签页；未安装 Edge 时使用默认浏览器");
            _toolTip.SetToolTip(_openInBrowserRadio, "在系统默认浏览器的标签页中打开");

            _suppressAutoCheckSave = false;

            // 工具栏
            Label toolsLabel = new Label();
            toolsLabel.Text = "工具";
            toolsLabel.Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold);
            toolsLabel.TextAlign = ContentAlignment.MiddleLeft;
            toolsLabel.Location = new Point(pad, S(350));
            toolsLabel.Size = new Size(S(42), S(32));
            Controls.Add(toolsLabel);

            _restartBtn = MakeButton("重启服务", Color.FromArgb(217, 83, 79), Color.White, S(88), S(32));
            _restartBtn.Location = new Point(pad + S(46), S(350));
            _restartBtn.Click += delegate { RestartServiceAsync(); };
            Controls.Add(_restartBtn);

            _logsBtn = MakeButton("查看日志", Color.FromArgb(236, 236, 238), Color.FromArgb(27, 27, 27), S(88), S(32));
            _logsBtn.Location = new Point(_restartBtn.Right + S(10), S(350));
            _logsBtn.Click += delegate { BrowserLauncher.OpenFolder(_logger.LogsDir, _logger); };
            Controls.Add(_logsBtn);

            _exitBtn = MakeButton("退出", Color.FromArgb(236, 236, 238), Color.FromArgb(27, 27, 27), S(70), S(32));
            _exitBtn.Location = new Point(_logsBtn.Right + S(10), S(350));
            _exitBtn.Click += delegate { ExitApp(); };
            Controls.Add(_exitBtn);

            // 托盘菜单与图标
            _trayMenu = new ContextMenuStrip();
            ToolStripMenuItem openItem = new ToolStripMenuItem("打开 MyPhotoMap");
            openItem.Font = new Font(openItem.Font, FontStyle.Bold);
            openItem.Click += delegate { OpenApp(); };
            _trayMenu.Items.Add(openItem);

            ToolStripMenuItem panelItem = new ToolStripMenuItem("控制面板");
            panelItem.Click += delegate { ShowPanel(); };
            _trayMenu.Items.Add(panelItem);

            _trayMenu.Items.Add(new ToolStripSeparator());

            ToolStripMenuItem restartItem = new ToolStripMenuItem("重启服务");
            restartItem.Click += delegate { RestartServiceAsync(); };
            _trayMenu.Items.Add(restartItem);

            ToolStripMenuItem exitItem = new ToolStripMenuItem("退出");
            exitItem.Click += delegate { ExitApp(); };
            _trayMenu.Items.Add(exitItem);

            _singleClickTimer = new System.Windows.Forms.Timer();
            _singleClickTimer.Interval = Math.Max(180, SystemInformation.DoubleClickTime);
            _singleClickTimer.Tick += delegate
            {
                _singleClickTimer.Stop();
                ShowTrayMenu();
            };

            _trayIcon = new NotifyIcon();
            _trayIcon.Icon = _appIcon;
            _trayIcon.Text = "MyPhotoMap：正在启动";
            _trayIcon.Visible = true;
            _trayIcon.ContextMenuStrip = _trayMenu;
            _trayIcon.MouseUp += OnTrayMouseUp;
            _trayIcon.MouseDoubleClick += OnTrayMouseDoubleClick;

            _server.StateChanged += OnServerStateChanged;
            FormClosing += OnFormClosing;
            Shown += OnFirstShown;
            RefreshStatusUi();
        }

        private void OnFirstShown(object sender, EventArgs e)
        {
            Shown -= OnFirstShown;
            StartServiceAsync(true);
        }

        public void StartServiceInBackgroundOnStartup()
        {
            StartServiceAsync(false);
        }

        private void StartServiceAsync(bool triggeredFromWindow)
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                string err;
                bool ok = _server.Start(null, out err);
                if (ok && !_options.NoOpen)
                {
                    UserSettings s = _config.LoadUserSettings();
                    if (s.OpenBrowserOnStart && (!_options.IsStartup || triggeredFromWindow))
                    {
                        BrowserLauncher.OpenApp(_server.BaseUrl, s.UseDefaultBrowser, _logger);
                    }
                }
            });
        }

        private void RestartServiceAsync()
        {
            if (_server.State == ServerState.Restarting || _server.State == ServerState.Starting) return;
            ThreadPool.QueueUserWorkItem(delegate
            {
                string err;
                _server.Restart(out err);
            });
        }

        private void OpenApp()
        {
            if (_server.State != ServerState.Running)
            {
                string err;
                if (!_server.Start(null, out err))
                {
                    ShowPanel();
                    MessageBox.Show(this, "启动失败：" + (err ?? "请查看日志"), "MyPhotoMap", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }
            }
            BrowserLauncher.OpenApp(_server.BaseUrl, _config.LoadUserSettings().UseDefaultBrowser, _logger);
        }

        public void ShowPanel()
        {
            if (!Visible) Show();
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            TopMost = true;
            TopMost = false;
        }

        private void ExitApp()
        {
            if (_exiting) return;
            _exiting = true;
            _logger.Info("用户点击退出，正在停止服务…");
            _trayIcon.Visible = false;
            _server.Stop();
            _trayIcon.Dispose();
            Close();
            Application.Exit();
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (!_exiting && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
                _logger.Info("窗口已收起到托盘，服务继续运行");
            }
        }

        private void OnTrayMouseUp(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left)
            {
                _singleClickTimer.Stop();
                _singleClickTimer.Start();
            }
        }

        private void OnTrayMouseDoubleClick(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left)
            {
                _singleClickTimer.Stop();
                OpenApp();
            }
        }

        private void ShowTrayMenu()
        {
            try
            {
                System.Reflection.MethodInfo mi = typeof(NotifyIcon).GetMethod("ShowContextMenu",
                    System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
                if (mi != null)
                {
                    mi.Invoke(_trayIcon, null);
                    return;
                }
            }
            catch { }
            _trayMenu.Show(Cursor.Position);
        }

        private void OnServerStateChanged()
        {
            if (IsDisposed || !IsHandleCreated) return;
            try
            {
                BeginInvoke((MethodInvoker)RefreshStatusUi);
            }
            catch { }
        }

        private void RefreshStatusUi()
        {
            ServerState st = _server.State;
            string labelText;
            string trayText;
            Color dotColor;

            switch (st)
            {
                case ServerState.Running:
                    labelText = "运行中";
                    trayText = "MyPhotoMap：运行中";
                    dotColor = Color.FromArgb(34, 163, 90);
                    _openAppBtn.Enabled = true;
                    _restartBtn.Enabled = true;
                    break;
                case ServerState.Starting:
                    labelText = "正在启动…";
                    trayText = "MyPhotoMap：正在启动";
                    dotColor = Color.FromArgb(224, 161, 0);
                    _openAppBtn.Enabled = false;
                    _restartBtn.Enabled = false;
                    break;
                case ServerState.Restarting:
                    labelText = "正在重启…";
                    trayText = "MyPhotoMap：正在重启";
                    dotColor = Color.FromArgb(224, 161, 0);
                    _openAppBtn.Enabled = false;
                    _restartBtn.Enabled = false;
                    break;
                case ServerState.Failed:
                    labelText = "启动失败";
                    trayText = "MyPhotoMap：启动失败";
                    dotColor = Color.FromArgb(192, 57, 43);
                    _openAppBtn.Enabled = true;
                    _restartBtn.Enabled = true;
                    break;
                default:
                    labelText = "已停止";
                    trayText = "MyPhotoMap：已停止";
                    dotColor = Color.FromArgb(192, 57, 43);
                    _openAppBtn.Enabled = true;
                    _restartBtn.Enabled = true;
                    break;
            }

            _statusDot.DotColor = dotColor;
            _statusLabel.Text = labelText;
            _addrLabel.Text = string.IsNullOrEmpty(_server.LastError)
                ? "地址：" + _server.BaseUrl
                : "地址：" + _server.BaseUrl + "  ·  " + _server.LastError;
            _versionLabel.Text = "版本 " + _server.CurrentVersion;
            _trayIcon.Text = trayText.Length > 63 ? trayText.Substring(0, 63) : trayText;
        }

        private void OnCheckUpdateClick(object sender, EventArgs e)
        {
            if (_pendingUpdate != null && _pendingUpdate.HasUpdate)
            {
                OpenUpdateDialog(_pendingUpdate);
                return;
            }
            if (_checkingUpdate) return;
            _checkingUpdate = true;
            _checkUpdateBtn.Enabled = false;
            _updateMsgLabel.ForeColor = Color.FromArgb(107, 107, 107);
            _updateMsgLabel.Text = "正在检查…";

            string curVer = _server.CurrentVersion;
            ThreadPool.QueueUserWorkItem(delegate
            {
                UpdateCheckResult res = _updater.CheckForUpdate(curVer);
                if (IsDisposed) return;
                try
                {
                    BeginInvoke((MethodInvoker)delegate
                    {
                        _checkingUpdate = false;
                        _checkUpdateBtn.Enabled = true;
                        if (!res.Ok)
                        {
                            _pendingUpdate = null;
                            _updateMsgLabel.ForeColor = Color.FromArgb(145, 75, 0);
                            _updateMsgLabel.Text = res.Error;
                            _checkUpdateBtn.Text = "检查更新";
                            return;
                        }
                        if (!res.HasUpdate)
                        {
                            _pendingUpdate = null;
                            _updateMsgLabel.ForeColor = Color.FromArgb(107, 107, 107);
                            _updateMsgLabel.Text = "已是最新";
                            _checkUpdateBtn.Text = "检查更新";
                            return;
                        }
                        _pendingUpdate = res;
                        _updateMsgLabel.ForeColor = Color.FromArgb(47, 125, 79);
                        _updateMsgLabel.Text = res.RequiresFullInstaller
                            ? "有新版本 " + res.LatestVersion + "（需完整安装包）"
                            : "有新版本 " + res.LatestVersion;
                        _checkUpdateBtn.Text = "查看";
                        OpenUpdateDialog(res);
                    });
                }
                catch { }
            });
        }

        private void OpenUpdateDialog(UpdateCheckResult info)
        {
            using (UpdateDialogForm dlg = new UpdateDialogForm(info, _updater, _server, _logger, _appIcon))
            {
                dlg.ShowDialog(this);
                if (dlg.UpdateSucceeded)
                {
                    _pendingUpdate = null;
                    _versionLabel.Text = "版本 " + _server.CurrentVersion;
                    _updateMsgLabel.ForeColor = Color.FromArgb(107, 107, 107);
                    _updateMsgLabel.Text = "已是最新";
                    _checkUpdateBtn.Text = "检查更新";
                }
            }
        }

        private void OnAutoStartChanged(object sender, EventArgs e)
        {
            if (_suppressAutoCheckSave) return;
            try
            {
                _config.SetAutoStartEnabled(_autoStartCheck.Checked);
            }
            catch (Exception ex)
            {
                _suppressAutoCheckSave = true;
                _autoStartCheck.Checked = !_autoStartCheck.Checked;
                _suppressAutoCheckSave = false;
                MessageBox.Show(this, "设置失败：" + ex.Message, "MyPhotoMap", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        private void OnOpenOnStartChanged(object sender, EventArgs e)
        {
            if (_suppressAutoCheckSave) return;
            UserSettings s = _config.LoadUserSettings();
            s.OpenBrowserOnStart = _openOnStartCheck.Checked;
            _config.SaveUserSettings(s);
        }

        private void OnOpenModeChanged(object sender, EventArgs e)
        {
            if (_suppressAutoCheckSave) return;
            UserSettings s = _config.LoadUserSettings();
            s.UseDefaultBrowser = _openInBrowserRadio.Checked;
            _config.SaveUserSettings(s);
        }

        private static Button MakeButton(string text, Color back, Color fore, int width, int height)
        {
            Button btn = new Button();
            btn.Text = text;
            btn.BackColor = back;
            btn.ForeColor = fore;
            btn.FlatStyle = FlatStyle.Flat;
            btn.FlatAppearance.BorderSize = 0;
            btn.Size = new Size(width, height);
            btn.Cursor = Cursors.Hand;
            return btn;
        }
    }
}
