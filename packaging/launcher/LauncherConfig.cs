using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace MyPhotoMapLauncher
{
    internal sealed class LauncherOptions
    {
        public string DataDirOverride;
        public string UpdateUrlOverride;
        public int? PortOverride;
        public bool IsStartup;
        public bool NoOpen;
        public string InstanceId;

        public LauncherOptions()
        {
            InstanceId = "Default";
        }

        public static LauncherOptions Parse(string[] args)
        {
            LauncherOptions opt = new LauncherOptions();
            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i] ?? "";
                if (string.Equals(a, "--data-dir", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                    opt.DataDirOverride = args[++i];
                else if (string.Equals(a, "--update-url", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                    opt.UpdateUrlOverride = args[++i];
                else if (string.Equals(a, "--port", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    int p;
                    if (int.TryParse(args[++i], out p) && p >= 1 && p <= 65535)
                        opt.PortOverride = p;
                }
                else if (string.Equals(a, "--instance-id", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    string id = args[++i].Trim();
                    if (id.Length > 0) opt.InstanceId = id;
                }
                else if (string.Equals(a, "--startup", StringComparison.OrdinalIgnoreCase))
                    opt.IsStartup = true;
                else if (string.Equals(a, "--no-open", StringComparison.OrdinalIgnoreCase))
                    opt.NoOpen = true;
            }
            return opt;
        }
    }

    internal sealed class UserSettings
    {
        public bool OpenBrowserOnStart;
        // true：用系统默认浏览器打开；false：独立窗口（Edge 应用模式）
        public bool UseDefaultBrowser;

        public UserSettings()
        {
            OpenBrowserOnStart = false;
            UseDefaultBrowser = false;
        }
    }

    internal sealed class AppVersionMeta
    {
        public string Version;
        public int NodeMajor;
        public string NodeVersion;
        public string RuntimeHash;
        public string DepsHash;
        public Dictionary<string, string> NativeDeps;

        public AppVersionMeta()
        {
            Version = "0.1.0";
            RuntimeHash = "";
            DepsHash = "";
            NodeVersion = "";
            NativeDeps = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        }
    }

    internal sealed class LauncherConfig
    {
        public const int DefaultPort = 5280;
        public const string DefaultUpdateUrl = "https://api.github.com/repos/NEAL3K/MyPhotoMap/releases/latest";
        public const string DefaultDownloadPageUrl = "https://github.com/NEAL3K/MyPhotoMap/releases/latest";
        private const string RegAppKey = @"Software\MyPhotoMap";
        private const string RegRunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RegRunValueName = "MyPhotoMap";

        public string InstallDir { get; private set; }
        public string DataDir { get; private set; }
        public string UpdateUrl { get; private set; }
        public int PreferredPort { get; private set; }
        public string ExePath { get; private set; }
        public string NodeExePath { get; private set; }
        public string AppDir { get; private set; }
        public string AppPrevDir { get; private set; }
        public string AppStagingDir { get; private set; }
        public string UpdatesDir { get; private set; }
        public string ServerEntryPath { get; private set; }
        public string WebDir { get; private set; }
        public string RuntimeManifestPath { get; private set; }
        public string AppVersionPath { get; private set; }
        public string SettingsFilePath { get; private set; }
        public string RuntimeInfoPath { get; private set; }

        public static LauncherConfig Load(LauncherOptions options)
        {
            LauncherConfig cfg = new LauncherConfig();
            cfg.ExePath = System.Reflection.Assembly.GetExecutingAssembly().Location;
            cfg.InstallDir = Path.GetDirectoryName(cfg.ExePath);
            cfg.NodeExePath = Path.Combine(cfg.InstallDir, "runtime", "node.exe");
            cfg.AppDir = Path.Combine(cfg.InstallDir, "app");
            cfg.AppPrevDir = Path.Combine(cfg.InstallDir, "app.prev");
            cfg.AppStagingDir = Path.Combine(cfg.InstallDir, "app.staging");
            cfg.UpdatesDir = Path.Combine(cfg.InstallDir, "updates");
            cfg.ServerEntryPath = Path.Combine(cfg.AppDir, "server", "index.mjs");
            cfg.WebDir = Path.Combine(cfg.AppDir, "web");
            cfg.RuntimeManifestPath = Path.Combine(cfg.InstallDir, "runtime-manifest.json");
            cfg.AppVersionPath = Path.Combine(cfg.AppDir, "version.json");

            Dictionary<string, object> installCfg = ReadJsonDict(Path.Combine(cfg.InstallDir, "install-config.json"));

            // 数据目录优先级：--data-dir > PHOTOMAP_DATA_DIR > install-config.json > 注册表 > %APPDATA%\MyPhotoMap
            string dataDir = FirstNonEmpty(
                options.DataDirOverride,
                Environment.GetEnvironmentVariable("PHOTOMAP_DATA_DIR"),
                GetString(installCfg, "dataDir"),
                ReadRegistryString(RegAppKey, "DataDir"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "MyPhotoMap")
            );
            cfg.DataDir = Path.GetFullPath(dataDir);
            cfg.SettingsFilePath = Path.Combine(cfg.DataDir, "launcher-settings.json");
            cfg.RuntimeInfoPath = Path.Combine(cfg.DataDir, "runtime.json");

            // 更新源优先级：--update-url > PHOTOMAP_UPDATE_URL > install-config.json > 默认 GitHub Releases API
            cfg.UpdateUrl = FirstNonEmpty(
                options.UpdateUrlOverride,
                Environment.GetEnvironmentVariable("PHOTOMAP_UPDATE_URL"),
                GetString(installCfg, "updateUrl"),
                DefaultUpdateUrl
            );

            // 首选端口优先级：--port > PHOTOMAP_PORT > install-config.json > 5280
            int port = DefaultPort;
            if (options.PortOverride.HasValue)
            {
                port = options.PortOverride.Value;
            }
            else
            {
                int envPort;
                if (int.TryParse(Environment.GetEnvironmentVariable("PHOTOMAP_PORT"), out envPort) && envPort >= 1 && envPort <= 65535)
                {
                    port = envPort;
                }
                else
                {
                    int cfgPort = GetInt(installCfg, "port", 0);
                    if (cfgPort >= 1 && cfgPort <= 65535) port = cfgPort;
                }
            }
            cfg.PreferredPort = port;

            return cfg;
        }

        public UserSettings LoadUserSettings()
        {
            UserSettings s = new UserSettings();
            Dictionary<string, object> d = ReadJsonDict(SettingsFilePath);
            if (d != null && d.ContainsKey("openBrowserOnStart"))
            {
                object v = d["openBrowserOnStart"];
                if (v is bool) s.OpenBrowserOnStart = (bool)v;
            }
            if (d != null) s.UseDefaultBrowser = GetString(d, "openMode") == "browser";
            return s;
        }

        public void SaveUserSettings(UserSettings s)
        {
            try
            {
                if (!Directory.Exists(DataDir)) Directory.CreateDirectory(DataDir);
                Dictionary<string, object> d = new Dictionary<string, object>();
                d["openBrowserOnStart"] = s.OpenBrowserOnStart;
                d["openMode"] = s.UseDefaultBrowser ? "browser" : "window";
                JavaScriptSerializer js = new JavaScriptSerializer();
                File.WriteAllText(SettingsFilePath, js.Serialize(d), Encoding.UTF8);
            }
            catch { }
        }

        public AppVersionMeta LoadAppVersionMeta()
        {
            return ParseMeta(ReadJsonDict(AppVersionPath));
        }

        public AppVersionMeta LoadRuntimeManifest()
        {
            return ParseMeta(ReadJsonDict(RuntimeManifestPath));
        }

        public static AppVersionMeta ParseMeta(Dictionary<string, object> d)
        {
            AppVersionMeta m = new AppVersionMeta();
            if (d == null) return m;
            string v = GetString(d, "version");
            if (!string.IsNullOrEmpty(v)) m.Version = v;
            m.NodeVersion = GetString(d, "nodeVersion") ?? "";
            m.NodeMajor = GetInt(d, "nodeMajor", ParseMajor(m.NodeVersion));
            m.RuntimeHash = GetString(d, "runtimeHash") ?? "";
            m.DepsHash = GetString(d, "depsHash") ?? "";
            if (d.ContainsKey("nativeDeps"))
            {
                Dictionary<string, object> nd = d["nativeDeps"] as Dictionary<string, object>;
                if (nd != null)
                {
                    foreach (KeyValuePair<string, object> kv in nd)
                    {
                        m.NativeDeps[kv.Key] = kv.Value != null ? Convert.ToString(kv.Value) : "";
                    }
                }
            }
            return m;
        }

        private static int ParseMajor(string ver)
        {
            if (string.IsNullOrEmpty(ver)) return 0;
            string s = ver.Trim().TrimStart('v', 'V');
            int dot = s.IndexOf('.');
            string part = dot > 0 ? s.Substring(0, dot) : s;
            int n;
            return int.TryParse(part, out n) ? n : 0;
        }

        public bool GetAutoStartEnabled()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RegRunKey, false))
                {
                    if (key == null) return false;
                    object val = key.GetValue(RegRunValueName);
                    return val != null && !string.IsNullOrEmpty(Convert.ToString(val));
                }
            }
            catch
            {
                return false;
            }
        }

        public void SetAutoStartEnabled(bool enabled)
        {
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(RegRunKey))
            {
                if (key == null) throw new InvalidOperationException("无法访问启动项注册表");
                if (enabled)
                    key.SetValue(RegRunValueName, "\"" + ExePath + "\" --startup");
                else
                    key.DeleteValue(RegRunValueName, false);
            }
        }

        public string ReadRuntimeToken()
        {
            Dictionary<string, object> d = ReadJsonDict(RuntimeInfoPath);
            return GetString(d, "token");
        }

        public static Dictionary<string, object> ReadJsonDict(string path)
        {
            try
            {
                if (string.IsNullOrEmpty(path) || !File.Exists(path)) return null;
                string text = File.ReadAllText(path, Encoding.UTF8);
                JavaScriptSerializer js = new JavaScriptSerializer();
                return js.Deserialize<Dictionary<string, object>>(text);
            }
            catch
            {
                return null;
            }
        }

        public static string GetString(Dictionary<string, object> d, string key)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return null;
            return Convert.ToString(d[key]).Trim();
        }

        public static int GetInt(Dictionary<string, object> d, string key, int fallback)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return fallback;
            int n;
            return int.TryParse(Convert.ToString(d[key]), out n) ? n : fallback;
        }

        public static long GetLong(Dictionary<string, object> d, string key, long fallback)
        {
            if (d == null || !d.ContainsKey(key) || d[key] == null) return fallback;
            long n;
            return long.TryParse(Convert.ToString(d[key]), out n) ? n : fallback;
        }

        private static string ReadRegistryString(string subKey, string valueName)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(subKey, false))
                {
                    if (key == null) return null;
                    object v = key.GetValue(valueName);
                    return v != null ? Convert.ToString(v).Trim() : null;
                }
            }
            catch
            {
                return null;
            }
        }

        private static string FirstNonEmpty(params string[] values)
        {
            for (int i = 0; i < values.Length; i++)
            {
                if (!string.IsNullOrEmpty(values[i]) && values[i].Trim().Length > 0)
                    return values[i].Trim();
            }
            return "";
        }
    }
}
