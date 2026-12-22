using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace MyPhotoMapLauncher
{
    internal sealed class UpdateCheckResult
    {
        public bool Ok;
        public bool HasUpdate;
        public bool RequiresFullInstaller;
        public string Error;
        public string CurrentVersion;
        public string LatestVersion;
        public string PublishedAt;
        public List<string> Notes;
        public string UpdateZipUrl;
        public string UpdateZipSha256;
        public long UpdateZipSize;
        public string InstallerPageUrl;
        public string IncompatibleReason;

        public UpdateCheckResult()
        {
            Notes = new List<string>();
        }
    }

    internal sealed class UpdateApplyResult
    {
        public bool Ok;
        public bool RolledBack;
        public string Error;
        public string NewVersion;
        public string OldVersion;
    }

    internal sealed class Updater
    {
        private readonly LauncherConfig _config;
        private readonly Logger _logger;

        public Updater(LauncherConfig config, Logger logger)
        {
            _config = config;
            _logger = logger;
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        }

        public UpdateCheckResult CheckForUpdate(string currentVersion)
        {
            UpdateCheckResult res = new UpdateCheckResult();
            res.CurrentVersion = currentVersion;
            try
            {
                string raw = DownloadString(_config.UpdateUrl, 12000);
                JavaScriptSerializer js = new JavaScriptSerializer();
                Dictionary<string, object> root = js.Deserialize<Dictionary<string, object>>(raw);
                if (root == null)
                {
                    res.Error = "更新信息格式不正确";
                    return res;
                }

                // 如果返回的是 GitHub Releases API 结构，则从中提取 update-manifest.json 资产下载
                Dictionary<string, object> manifest = root;
                if (root.ContainsKey("tag_name") && root.ContainsKey("assets"))
                {
                    string manifestAssetUrl = FindAssetUrl(root, "update-manifest.json");
                    if (string.IsNullOrEmpty(manifestAssetUrl))
                    {
                        res.Error = "未找到版本清单 update-manifest.json";
                        return res;
                    }
                    string manifestRaw = DownloadString(manifestAssetUrl, 12000);
                    manifest = js.Deserialize<Dictionary<string, object>>(manifestRaw);
                    if (manifest == null)
                    {
                        res.Error = "版本清单格式不正确";
                        return res;
                    }
                    string ghPage = LauncherConfig.GetString(root, "html_url");
                    if (!string.IsNullOrEmpty(ghPage)) res.InstallerPageUrl = ghPage;
                }

                string latest = LauncherConfig.GetString(manifest, "version");
                if (string.IsNullOrEmpty(latest))
                {
                    res.Error = "版本清单缺少版本号";
                    return res;
                }

                res.Ok = true;
                res.LatestVersion = latest.TrimStart('v', 'V');
                res.PublishedAt = LauncherConfig.GetString(manifest, "publishedAt") ?? "";
                res.Notes = ReadStringList(manifest, "notes");

                if (CompareVersions(res.LatestVersion, currentVersion) <= 0)
                {
                    res.HasUpdate = false;
                    return res;
                }

                res.HasUpdate = true;

                // 安装包下载页面兜底
                if (manifest.ContainsKey("installer"))
                {
                    Dictionary<string, object> inst = manifest["installer"] as Dictionary<string, object>;
                    string pageUrl = LauncherConfig.GetString(inst, "pageUrl");
                    if (string.IsNullOrEmpty(pageUrl)) pageUrl = LauncherConfig.GetString(inst, "url");
                    if (!string.IsNullOrEmpty(pageUrl)) res.InstallerPageUrl = pageUrl;
                }
                if (string.IsNullOrEmpty(res.InstallerPageUrl))
                    res.InstallerPageUrl = "https://github.com/NEAL3K/MyPhotoMap-releases/releases/latest";

                // 底层组件（Node 版本、原生依赖、依赖列表）兼容性判断
                AppVersionMeta localRuntime = _config.LoadRuntimeManifest();
                AppVersionMeta remoteMeta = LauncherConfig.ParseMeta(manifest);
                string incompat = CheckCompatibility(localRuntime, remoteMeta);
                if (!string.IsNullOrEmpty(incompat))
                {
                    res.RequiresFullInstaller = true;
                    res.IncompatibleReason = incompat;
                    return res;
                }

                // 读取更新包信息
                if (manifest.ContainsKey("update"))
                {
                    Dictionary<string, object> upd = manifest["update"] as Dictionary<string, object>;
                    res.UpdateZipUrl = LauncherConfig.GetString(upd, "url") ?? "";
                    res.UpdateZipSha256 = LauncherConfig.GetString(upd, "sha256") ?? "";
                    res.UpdateZipSize = LauncherConfig.GetLong(upd, "size", 0);
                }

                if (string.IsNullOrEmpty(res.UpdateZipUrl))
                {
                    res.RequiresFullInstaller = true;
                    res.IncompatibleReason = "未提供增量更新包，请下载完整安装包";
                }
                return res;
            }
            catch (Exception ex)
            {
                _logger.Error("检查更新失败：" + ex.Message);
                res.Ok = false;
                res.Error = FriendlyCheckError(ex);
                return res;
            }
        }

        private static string FriendlyCheckError(Exception ex)
        {
            WebException wex = ex as WebException;
            if (wex != null)
            {
                HttpWebResponse resp = wex.Response as HttpWebResponse;
                if (resp != null && resp.StatusCode == HttpStatusCode.NotFound)
                    return "暂时检查不到更新";
                if (wex.Status == WebExceptionStatus.Timeout
                    || wex.Status == WebExceptionStatus.ConnectFailure
                    || wex.Status == WebExceptionStatus.NameResolutionFailure
                    || wex.Status == WebExceptionStatus.ProxyNameResolutionFailure)
                    return "暂时无法连接更新服务器";
            }
            return "暂时检查不到更新";
        }

        public UpdateApplyResult ApplyUpdate(UpdateCheckResult info, ServerManager server, Action<int, string> onProgress)
        {
            UpdateApplyResult result = new UpdateApplyResult();
            result.OldVersion = server.CurrentVersion;
            result.NewVersion = info.LatestVersion;

            string zipPath = Path.Combine(_config.UpdatesDir, "update-" + info.LatestVersion + ".zip.part");
            try
            {
                if (!Directory.Exists(_config.UpdatesDir))
                    Directory.CreateDirectory(_config.UpdatesDir);
                if (File.Exists(zipPath)) File.Delete(zipPath);

                // 1. 下载更新包（失败时不碰现有程序目录）
                Report(onProgress, 0, "正在下载更新…");
                _logger.Info("开始下载更新包：" + info.UpdateZipUrl);
                DownloadFileWithProgress(info.UpdateZipUrl, zipPath, info.UpdateZipSize, delegate(int pct)
                {
                    Report(onProgress, Math.Min(65, (int)(pct * 0.65)), string.Format("正在下载更新… {0}%", pct));
                });

                // 2. SHA-256 校验（失败时不碰现有程序目录）
                Report(onProgress, 70, "正在校验更新包…");
                string actualHash = ComputeSha256Hex(zipPath);
                if (!string.IsNullOrEmpty(info.UpdateZipSha256)
                    && !string.Equals(actualHash, info.UpdateZipSha256.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException("校验失败：更新包哈希不一致");
                }
                _logger.Info("更新包校验通过：" + actualHash);

                // 3. 解压到 staging 并校验结构（失败时不碰现有程序目录）
                Report(onProgress, 80, "正在解压更新…");
                if (Directory.Exists(_config.AppStagingDir))
                    Directory.Delete(_config.AppStagingDir, true);
                Directory.CreateDirectory(_config.AppStagingDir);
                ZipFile.ExtractToDirectory(zipPath, _config.AppStagingDir);

                if (!ServerManager.IsValidAppDir(_config.AppStagingDir))
                    throw new InvalidOperationException("校验失败：更新包结构不完整");

                AppVersionMeta stagedMeta = LauncherConfig.ParseMeta(
                    LauncherConfig.ReadJsonDict(Path.Combine(_config.AppStagingDir, "version.json")));
                if (!string.Equals(stagedMeta.Version, info.LatestVersion, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException(string.Format("校验失败：更新包版本不匹配（{0}）", stagedMeta.Version));

                // 4. 停止服务并原子替换 app → app.prev，app.staging → app
                Report(onProgress, 88, "正在停止服务…");
                _logger.Info("停止旧服务以替换程序文件…");
                server.Stop();

                Report(onProgress, 92, "正在替换程序文件…");
                if (Directory.Exists(_config.AppPrevDir))
                    Directory.Delete(_config.AppPrevDir, true);

                if (Directory.Exists(_config.AppDir))
                    Directory.Move(_config.AppDir, _config.AppPrevDir);

                try
                {
                    Directory.Move(_config.AppStagingDir, _config.AppDir);
                }
                catch (Exception swapEx)
                {
                    // 替换瞬间失败：立刻把旧版移回
                    _logger.Error("替换 app 目录失败，立即恢复旧版：" + swapEx.Message);
                    if (!Directory.Exists(_config.AppDir) && Directory.Exists(_config.AppPrevDir))
                        Directory.Move(_config.AppPrevDir, _config.AppDir);
                    string restartErr;
                    server.Start(result.OldVersion, out restartErr);
                    result.RolledBack = true;
                    result.Error = "替换文件失败：" + swapEx.Message;
                    return result;
                }

                // 5. 启动新服务并校验版本号
                Report(onProgress, 96, "正在重启服务…");
                string startErr;
                bool started = server.Start(info.LatestVersion, out startErr);
                if (!started)
                {
                    _logger.Error("新版本启动失败，准备自动退回旧版本：" + startErr);
                    Report(onProgress, 96, "新版本启动失败，正在退回旧版本…");
                    RollbackAndRestart(server, result.OldVersion);
                    result.Ok = false;
                    result.RolledBack = true;
                    result.Error = startErr ?? "新版本无法启动";
                    return result;
                }

                Report(onProgress, 100, "更新完成");
                _logger.Info(string.Format("已成功更新：{0} → {1}", result.OldVersion, info.LatestVersion));
                result.Ok = true;
                return result;
            }
            catch (Exception ex)
            {
                _logger.Error("更新失败：" + ex.Message);
                CleanupDir(_config.AppStagingDir);
                result.Ok = false;
                result.Error = ex.Message;
                return result;
            }
            finally
            {
                try { if (File.Exists(zipPath)) File.Delete(zipPath); } catch { }
            }
        }

        private void RollbackAndRestart(ServerManager server, string oldVersion)
        {
            server.Stop();
            try
            {
                string failedDir = Path.Combine(_config.InstallDir, "app.failed");
                CleanupDir(failedDir);
                if (Directory.Exists(_config.AppDir))
                    Directory.Move(_config.AppDir, failedDir);
                if (Directory.Exists(_config.AppPrevDir))
                    Directory.Move(_config.AppPrevDir, _config.AppDir);
                CleanupDir(failedDir);
            }
            catch (Exception ex)
            {
                _logger.Error("回退目录时出错：" + ex.Message);
            }
            string err;
            if (!server.Start(oldVersion, out err))
                _logger.Error("退回旧版本后启动仍失败：" + err);
            else
                _logger.Info("已成功退回旧版本：" + oldVersion);
        }

        private static void CleanupDir(string dir)
        {
            try
            {
                if (Directory.Exists(dir)) Directory.Delete(dir, true);
            }
            catch { }
        }

        private static string CheckCompatibility(AppVersionMeta localRuntime, AppVersionMeta remote)
        {
            if (localRuntime.NodeMajor > 0 && remote.NodeMajor > 0 && localRuntime.NodeMajor != remote.NodeMajor)
                return string.Format("Node 运行时主版本变更（{0} → {1}）", localRuntime.NodeMajor, remote.NodeMajor);
            if (!string.IsNullOrEmpty(localRuntime.RuntimeHash) && !string.IsNullOrEmpty(remote.RuntimeHash)
                && !string.Equals(localRuntime.RuntimeHash, remote.RuntimeHash, StringComparison.OrdinalIgnoreCase))
                return "底层组件（sharp / better-sqlite3 / exiftool 等）版本变更";
            if (!string.IsNullOrEmpty(localRuntime.DepsHash) && !string.IsNullOrEmpty(remote.DepsHash)
                && !string.Equals(localRuntime.DepsHash, remote.DepsHash, StringComparison.OrdinalIgnoreCase))
                return "后端依赖包列表变更";
            return null;
        }

        private static string DownloadString(string url, int timeoutMs)
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            req.UserAgent = "MyPhotoMap-Launcher/1.0";
            req.Accept = "application/vnd.github+json, application/json";
            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            using (Stream s = resp.GetResponseStream())
            using (StreamReader sr = new StreamReader(s, Encoding.UTF8))
            {
                return sr.ReadToEnd();
            }
        }

        private static void DownloadFileWithProgress(string url, string destPath, long expectedSize, Action<int> onPct)
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.Timeout = 20000;
            req.ReadWriteTimeout = 30000;
            req.UserAgent = "MyPhotoMap-Launcher/1.0";
            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            using (Stream input = resp.GetResponseStream())
            using (FileStream output = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                long total = resp.ContentLength > 0 ? resp.ContentLength : expectedSize;
                byte[] buffer = new byte[64 * 1024];
                long downloaded = 0;
                int lastPct = -1;
                int read;
                while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
                {
                    output.Write(buffer, 0, read);
                    downloaded += read;
                    if (total > 0)
                    {
                        int pct = (int)Math.Min(100, (downloaded * 100L) / total);
                        if (pct != lastPct)
                        {
                            lastPct = pct;
                            if (onPct != null) onPct(pct);
                        }
                    }
                }
            }
        }

        private static string ComputeSha256Hex(string filePath)
        {
            using (FileStream fs = File.OpenRead(filePath))
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(fs);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++)
                    sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        private static string FindAssetUrl(Dictionary<string, object> release, string assetName)
        {
            object rawAssets = release["assets"];
            System.Collections.ArrayList list = rawAssets as System.Collections.ArrayList;
            if (list == null) return null;
            for (int i = 0; i < list.Count; i++)
            {
                Dictionary<string, object> a = list[i] as Dictionary<string, object>;
                if (string.Equals(LauncherConfig.GetString(a, "name"), assetName, StringComparison.OrdinalIgnoreCase))
                    return LauncherConfig.GetString(a, "browser_download_url");
            }
            return null;
        }

        private static List<string> ReadStringList(Dictionary<string, object> d, string key)
        {
            List<string> list = new List<string>();
            if (d == null || !d.ContainsKey(key) || d[key] == null) return list;
            System.Collections.ArrayList arr = d[key] as System.Collections.ArrayList;
            if (arr != null)
            {
                for (int i = 0; i < arr.Count; i++)
                {
                    if (arr[i] != null) list.Add(Convert.ToString(arr[i]));
                }
                return list;
            }
            object[] objArr = d[key] as object[];
            if (objArr != null)
            {
                for (int i = 0; i < objArr.Length; i++)
                {
                    if (objArr[i] != null) list.Add(Convert.ToString(objArr[i]));
                }
            }
            return list;
        }

        public static int CompareVersions(string a, string b)
        {
            int[] pa = ParseVersionParts(a);
            int[] pb = ParseVersionParts(b);
            for (int i = 0; i < 3; i++)
            {
                if (pa[i] != pb[i]) return pa[i].CompareTo(pb[i]);
            }
            return 0;
        }

        private static int[] ParseVersionParts(string v)
        {
            int[] parts = new int[] { 0, 0, 0 };
            if (string.IsNullOrEmpty(v)) return parts;
            string s = v.Trim().TrimStart('v', 'V');
            int dash = s.IndexOf('-');
            if (dash >= 0) s = s.Substring(0, dash);
            string[] segs = s.Split('.');
            for (int i = 0; i < Math.Min(3, segs.Length); i++)
            {
                int n;
                if (int.TryParse(segs[i], out n)) parts[i] = n;
            }
            return parts;
        }

        private static void Report(Action<int, string> cb, int pct, string text)
        {
            if (cb != null) cb(pct, text);
        }
    }
}
