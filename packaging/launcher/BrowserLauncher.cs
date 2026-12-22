using System;
using System.Diagnostics;
using System.IO;
using Microsoft.Win32;

namespace MyPhotoMapLauncher
{
    internal static class BrowserLauncher
    {
        public static void OpenApp(string url, bool useDefaultBrowser, Logger logger)
        {
            string edge = useDefaultBrowser ? null : FindEdgePath();
            if (!string.IsNullOrEmpty(edge))
            {
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = edge;
                    psi.Arguments = "--app=" + url;
                    psi.UseShellExecute = false;
                    Process.Start(psi);
                    logger.Info("已通过 Edge 应用模式打开：" + url);
                    return;
                }
                catch (Exception ex)
                {
                    logger.Warn("Edge 应用模式启动失败，改用默认浏览器：" + ex.Message);
                }
            }

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(url);
                psi.UseShellExecute = true;
                Process.Start(psi);
                logger.Info("已通过默认浏览器打开：" + url);
            }
            catch (Exception ex)
            {
                logger.Error("打开浏览器失败：" + ex.Message);
            }
        }

        public static void OpenUrl(string url, Logger logger)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(url);
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception ex)
            {
                logger.Error("打开网页失败：" + ex.Message);
            }
        }

        public static void OpenFolder(string path, Logger logger)
        {
            try
            {
                if (!Directory.Exists(path)) Directory.CreateDirectory(path);
                ProcessStartInfo psi = new ProcessStartInfo("explorer.exe", "\"" + path + "\"");
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception ex)
            {
                logger.Error("打开文件夹失败：" + ex.Message);
            }
        }

        private static string FindEdgePath()
        {
            string fromReg = ReadAppPath(Registry.LocalMachine, @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe");
            if (File.Exists(fromReg)) return fromReg;

            fromReg = ReadAppPath(Registry.LocalMachine, @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe");
            if (File.Exists(fromReg)) return fromReg;

            fromReg = ReadAppPath(Registry.CurrentUser, @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe");
            if (File.Exists(fromReg)) return fromReg;

            string[] candidates = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\Edge\Application\msedge.exe"),
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                if (File.Exists(candidates[i])) return candidates[i];
            }

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] dirs = pathEnv.Split(Path.PathSeparator);
            for (int i = 0; i < dirs.Length; i++)
            {
                try
                {
                    if (string.IsNullOrEmpty(dirs[i])) continue;
                    string candidate = Path.Combine(dirs[i].Trim(), "msedge.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }
            return null;
        }

        private static string ReadAppPath(RegistryKey hive, string subKey)
        {
            try
            {
                using (RegistryKey key = hive.OpenSubKey(subKey, false))
                {
                    if (key == null) return null;
                    object val = key.GetValue(null);
                    return val != null ? Convert.ToString(val).Trim('"') : null;
                }
            }
            catch
            {
                return null;
            }
        }
    }
}
