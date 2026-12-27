using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace MyPhotoMapLauncher
{
    internal enum ServerState
    {
        Stopped,
        Starting,
        Running,
        Restarting,
        Failed
    }

    internal sealed class HealthResult
    {
        public bool Ok;
        public string Version;
        public string BuildId;
        public string Error;
    }

    internal sealed class ServerManager : IDisposable
    {
        private readonly LauncherConfig _config;
        private readonly Logger _logger;
        private readonly object _lock = new object();

        private Process _process;
        private int _port;
        private string _currentVersion = "0.1.0";
        private ServerState _state = ServerState.Stopped;
        private string _lastError = "";
        private volatile bool _stoppingIntentionally;
        private System.Threading.Timer _healthWatchTimer;

        public event Action StateChanged;

        public ServerManager(LauncherConfig config, Logger logger)
        {
            _config = config;
            _logger = logger;
            _port = config.PreferredPort;
            _currentVersion = config.LoadAppVersionMeta().Version;
            _healthWatchTimer = new System.Threading.Timer(WatchCallback, null, 2000, 2000);
        }

        public ServerState State
        {
            get { lock (_lock) return _state; }
        }

        public int Port
        {
            get { lock (_lock) return _port; }
        }

        public string BaseUrl
        {
            get { return "http://localhost:" + Port; }
        }

        public string LastError
        {
            get { lock (_lock) return _lastError; }
        }

        public string CurrentVersion
        {
            get { lock (_lock) return _currentVersion; }
        }

        public void EnsureAppIntegrity()
        {
            bool appOk = IsValidAppDir(_config.AppDir);
            if (appOk) return;

            if (IsValidAppDir(_config.AppPrevDir))
            {
                _logger.Warn("检测到上次更新中断（app 目录不完整），正在从 app.prev 自动恢复旧版本…");
                try
                {
                    if (Directory.Exists(_config.AppDir))
                        Directory.Delete(_config.AppDir, true);
                    Directory.Move(_config.AppPrevDir, _config.AppDir);
                    _logger.Info("已从 app.prev 恢复旧版本");
                }
                catch (Exception ex)
                {
                    _logger.Error("从 app.prev 恢复旧版本失败：" + ex.Message);
                }
            }
        }

        public static bool IsValidAppDir(string dir)
        {
            return Directory.Exists(dir)
                && File.Exists(Path.Combine(dir, "version.json"))
                && File.Exists(Path.Combine(dir, "server", "index.mjs"))
                && File.Exists(Path.Combine(dir, "web", "index.html"));
        }

        public bool Start(string expectedVersion, out string error)
        {
            return StartInternal(ServerState.Starting, expectedVersion, 20000, out error);
        }

        public bool Restart(out string error)
        {
            SetState(ServerState.Restarting, "");
            StopInternal();
            return StartInternal(ServerState.Restarting, null, 20000, out error);
        }

        public void Stop()
        {
            StopInternal();
            SetState(ServerState.Stopped, "");
        }

        private bool StartInternal(ServerState transitionState, string expectedVersion, int timeoutMs, out string error)
        {
            error = null;
            EnsureAppIntegrity();

            if (!File.Exists(_config.NodeExePath))
            {
                error = "缺少运行环境 runtime\\node.exe";
                _logger.Error("启动失败：" + error);
                SetState(ServerState.Failed, error);
                return false;
            }
            if (!IsValidAppDir(_config.AppDir))
            {
                error = "程序文件不完整，请重新安装";
                _logger.Error("启动失败：" + error);
                SetState(ServerState.Failed, error);
                return false;
            }

            if (!Directory.Exists(_config.DataDir))
            {
                try
                {
                    Directory.CreateDirectory(_config.DataDir);
                }
                catch (Exception ex)
                {
                    error = "无法创建数据文件夹：" + ex.Message;
                    _logger.Error("启动失败：" + error);
                    SetState(ServerState.Failed, error);
                    return false;
                }
            }

            string version = _config.LoadAppVersionMeta().Version;
            int chosenPort = FindAvailablePort(_config.PreferredPort);
            if (chosenPort != _config.PreferredPort)
            {
                _logger.Warn(string.Format("默认端口 {0} 已被占用，改用空闲端口 {1}", _config.PreferredPort, chosenPort));
            }

            lock (_lock)
            {
                _stoppingIntentionally = false;
                _port = chosenPort;
                _currentVersion = version;
                _state = transitionState;
                _lastError = "";
            }
            RaiseStateChanged();

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = _config.NodeExePath;
                psi.Arguments = "\"" + _config.ServerEntryPath + "\"";
                psi.WorkingDirectory = _config.AppDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardInput = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;

                psi.EnvironmentVariables["NODE_ENV"] = "production";
                psi.EnvironmentVariables["PHOTOMAP_PACKAGED"] = "1";
                psi.EnvironmentVariables["PHOTOMAP_DATA_DIR"] = _config.DataDir;
                psi.EnvironmentVariables["PHOTOMAP_HOME"] = _config.DataDir;
                psi.EnvironmentVariables["PHOTOMAP_WEB_DIR"] = _config.WebDir;
                psi.EnvironmentVariables["PHOTOMAP_APP_VERSION"] = version;
                psi.EnvironmentVariables["PHOTOMAP_STOP_ON_STDIN_CLOSE"] = "1";
                psi.EnvironmentVariables["PORT"] = chosenPort.ToString();
                // Node 的后台线程数只能在启动时定，按本机线程数给足；同时处理几张由设置里的扫描线程决定。开发环境见 server/scripts/dev.mjs
                psi.EnvironmentVariables["UV_THREADPOOL_SIZE"] = (Environment.ProcessorCount + 4).ToString();

                Process p = new Process();
                p.StartInfo = psi;
                p.EnableRaisingEvents = true;
                p.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) _logger.ServerLine("OUT", e.Data);
                };
                p.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) _logger.ServerLine("ERR", e.Data);
                };
                p.Exited += delegate
                {
                    OnProcessExited(p);
                };

                p.Start();
                p.BeginOutputReadLine();
                p.BeginErrorReadLine();

                lock (_lock)
                {
                    _process = p;
                }
                _logger.Info(string.Format("已启动后端进程 PID={0}，端口={1}，版本={2}", p.Id, chosenPort, version));

                HealthResult health = WaitForHealth(p, chosenPort, timeoutMs);
                if (!health.Ok)
                {
                    error = health.Error ?? "服务启动超时";
                    _logger.Error("后端健康检查未通过：" + error);
                    StopInternal();
                    SetState(ServerState.Failed, error);
                    return false;
                }

                if (!string.IsNullOrEmpty(expectedVersion) && !string.Equals(health.Version, expectedVersion, StringComparison.OrdinalIgnoreCase))
                {
                    error = string.Format("服务版本不符（期望 {0}，实际 {1}）", expectedVersion, health.Version);
                    _logger.Error(error);
                    StopInternal();
                    SetState(ServerState.Failed, error);
                    return false;
                }

                lock (_lock)
                {
                    if (!string.IsNullOrEmpty(health.Version))
                        _currentVersion = health.Version;
                    _state = ServerState.Running;
                    _lastError = "";
                }
                _logger.Info(string.Format("服务运行中：http://localhost:{0}（版本 {1}）", chosenPort, _currentVersion));
                RaiseStateChanged();
                return true;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                _logger.Error("启动后端进程失败：" + ex);
                StopInternal();
                SetState(ServerState.Failed, error);
                return false;
            }
        }

        private void StopInternal()
        {
            Process p;
            int port;
            lock (_lock)
            {
                _stoppingIntentionally = true;
                p = _process;
                port = _port;
                _process = null;
            }
            if (p == null) return;

            try
            {
                if (!p.HasExited)
                {
                    TryGracefulShutdown(port);
                    if (!p.WaitForExit(4000))
                    {
                        _logger.Warn("优雅停止超时，强制结束进程树 PID=" + p.Id);
                        KillProcessTree(p.Id);
                        p.WaitForExit(3000);
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.Warn("停止后端进程时出错：" + ex.Message);
            }
            finally
            {
                try { p.StandardInput.Close(); } catch { }
                try { p.Dispose(); } catch { }
            }
        }

        private void TryGracefulShutdown(int port)
        {
            try
            {
                string token = _config.ReadRuntimeToken();
                if (string.IsNullOrEmpty(token)) return;
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/shutdown");
                req.Method = "POST";
                req.Timeout = 2000;
                req.ReadWriteTimeout = 2000;
                req.ContentLength = 0;
                req.Headers["X-PhotoMap-Token"] = token;
                using (WebResponse resp = req.GetResponse()) { }
            }
            catch { }
        }

        private static void KillProcessTree(int pid)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("taskkill.exe", "/PID " + pid + " /T /F");
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                using (Process tk = Process.Start(psi))
                {
                    if (tk != null) tk.WaitForExit(3000);
                }
            }
            catch { }
        }

        private HealthResult WaitForHealth(Process p, int port, int timeoutMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            HealthResult last = new HealthResult();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                if (p.HasExited)
                {
                    last.Ok = false;
                    last.Error = "服务进程已退出（退出码 " + p.ExitCode + "），请查看日志";
                    return last;
                }
                HealthResult hr = CheckHealth(port, 1200);
                if (hr.Ok) return hr;
                last = hr;
                Thread.Sleep(250);
            }
            last.Ok = false;
            if (string.IsNullOrEmpty(last.Error))
                last.Error = "等待服务就绪超时，请查看日志";
            return last;
        }

        public static HealthResult CheckHealth(int port, int timeoutMs)
        {
            HealthResult r = new HealthResult();
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/health");
                req.Method = "GET";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (Stream s = resp.GetResponseStream())
                using (StreamReader sr = new StreamReader(s, Encoding.UTF8))
                {
                    string body = sr.ReadToEnd();
                    JavaScriptSerializer js = new JavaScriptSerializer();
                    System.Collections.Generic.Dictionary<string, object> d =
                        js.Deserialize<System.Collections.Generic.Dictionary<string, object>>(body);
                    string status = LauncherConfig.GetString(d, "status");
                    if (resp.StatusCode == HttpStatusCode.OK && status == "ok")
                    {
                        r.Ok = true;
                        r.Version = LauncherConfig.GetString(d, "version") ?? "";
                        r.BuildId = LauncherConfig.GetString(d, "buildId") ?? "";
                        return r;
                    }
                    r.Error = "健康检查返回异常状态";
                }
            }
            catch (Exception ex)
            {
                r.Error = ex.Message;
            }
            return r;
        }

        private void OnProcessExited(Process p)
        {
            bool shouldNotify = false;
            lock (_lock)
            {
                if (_process == p && !_stoppingIntentionally)
                {
                    _process = null;
                    if (_state == ServerState.Running)
                    {
                        _state = ServerState.Stopped;
                        _lastError = "服务已意外停止（退出码 " + p.ExitCode + "）";
                        _logger.Error(_lastError);
                        shouldNotify = true;
                    }
                }
            }
            if (shouldNotify) RaiseStateChanged();
        }

        private void WatchCallback(object state)
        {
            bool shouldNotify = false;
            lock (_lock)
            {
                if (_state == ServerState.Running && _process != null)
                {
                    try
                    {
                        if (_process.HasExited)
                        {
                            _lastError = "服务已意外停止（退出码 " + _process.ExitCode + "）";
                            _logger.Error(_lastError);
                            _process = null;
                            _state = ServerState.Stopped;
                            shouldNotify = true;
                        }
                    }
                    catch { }
                }
            }
            if (shouldNotify) RaiseStateChanged();
        }

        private static int FindAvailablePort(int preferred)
        {
            if (IsPortAvailable(preferred)) return preferred;
            for (int offset = 1; offset <= 60; offset++)
            {
                int candidate = preferred + offset;
                if (candidate > 65000) break;
                // 避开开发与预览端口区间
                if (candidate == 5173 || candidate == 5175 || (candidate >= 5160 && candidate <= 5199))
                    continue;
                if (IsPortAvailable(candidate)) return candidate;
            }
            TcpListener listener = new TcpListener(IPAddress.Loopback, 0);
            try
            {
                listener.Start();
                return ((IPEndPoint)listener.LocalEndpoint).Port;
            }
            finally
            {
                listener.Stop();
            }
        }

        private static bool IsPortAvailable(int port)
        {
            TcpListener listener = null;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, port);
                listener.Start();
                return true;
            }
            catch (SocketException)
            {
                return false;
            }
            finally
            {
                if (listener != null)
                {
                    try { listener.Stop(); } catch { }
                }
            }
        }

        private void SetState(ServerState state, string error)
        {
            lock (_lock)
            {
                _state = state;
                _lastError = error ?? "";
            }
            RaiseStateChanged();
        }

        private void RaiseStateChanged()
        {
            Action handler = StateChanged;
            if (handler != null) handler();
        }

        public void Dispose()
        {
            try { _healthWatchTimer.Dispose(); } catch { }
            StopInternal();
        }
    }
}
