using System;
using System.IO;
using System.Text;

namespace MyPhotoMapLauncher
{
    internal sealed class Logger
    {
        private const long MaxLogBytes = 5 * 1024 * 1024;
        private readonly object _lock = new object();
        private readonly string _logsDir;
        private readonly string _launcherLogPath;
        private readonly string _serverLogPath;

        public Logger(string dataDir)
        {
            _logsDir = Path.Combine(dataDir, "logs");
            _launcherLogPath = Path.Combine(_logsDir, "launcher.log");
            _serverLogPath = Path.Combine(_logsDir, "server.log");
            EnsureDir();
        }

        public string LogsDir
        {
            get { return _logsDir; }
        }

        private void EnsureDir()
        {
            try
            {
                if (!Directory.Exists(_logsDir))
                    Directory.CreateDirectory(_logsDir);
            }
            catch { }
        }

        public void Info(string message)
        {
            Write(_launcherLogPath, "INFO", message);
        }

        public void Warn(string message)
        {
            Write(_launcherLogPath, "WARN", message);
        }

        public void Error(string message)
        {
            Write(_launcherLogPath, "ERROR", message);
        }

        public void ServerLine(string stream, string line)
        {
            if (line == null) return;
            Write(_serverLogPath, stream, line);
        }

        private void Write(string filePath, string level, string message)
        {
            lock (_lock)
            {
                try
                {
                    EnsureDir();
                    RotateIfNeeded(filePath);
                    string line = string.Format("[{0:yyyy-MM-dd HH:mm:ss.fff}] [{1}] {2}{3}",
                        DateTime.Now, level, message, Environment.NewLine);
                    File.AppendAllText(filePath, line, Encoding.UTF8);
                }
                catch { }
            }
        }

        private static void RotateIfNeeded(string filePath)
        {
            try
            {
                FileInfo fi = new FileInfo(filePath);
                if (!fi.Exists || fi.Length < MaxLogBytes) return;
                string oldPath = filePath + ".old";
                if (File.Exists(oldPath)) File.Delete(oldPath);
                File.Move(filePath, oldPath);
            }
            catch { }
        }
    }
}
