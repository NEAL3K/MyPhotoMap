using System;
using System.Threading;
using System.Windows.Forms;

namespace MyPhotoMapLauncher
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            LauncherOptions options = LauncherOptions.Parse(args);
            string mutexName = @"Local\MyPhotoMap.Launcher." + options.InstanceId;
            string showEventName = @"Local\MyPhotoMap.Launcher.Show." + options.InstanceId;

            bool createdNew;
            using (Mutex mutex = new Mutex(true, mutexName, out createdNew))
            {
                if (!createdNew)
                {
                    // 已有实例运行：唤醒已有的控制面板并退出
                    try
                    {
                        using (EventWaitHandle showEvt = EventWaitHandle.OpenExisting(showEventName))
                        {
                            showEvt.Set();
                        }
                    }
                    catch { }
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                LauncherConfig config = LauncherConfig.Load(options);
                Logger logger = new Logger(config.DataDir);
                logger.Info(string.Format("控制程序启动：InstallDir={0}，DataDir={1}，PreferredPort={2}，UpdateUrl={3}",
                    config.InstallDir, config.DataDir, config.PreferredPort, config.UpdateUrl));

                using (EventWaitHandle showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, showEventName))
                using (ServerManager server = new ServerManager(config, logger))
                {
                    Updater updater = new Updater(config, logger);
                    ControlPanelForm form = new ControlPanelForm(config, options, logger, server, updater);

                    // 后台监听二次启动信号，唤醒控制面板
                    bool stopListener = false;
                    Thread listenerThread = new Thread(delegate()
                    {
                        while (!stopListener)
                        {
                            if (showEvent.WaitOne(500) && !stopListener)
                            {
                                if (!form.IsDisposed && form.IsHandleCreated)
                                {
                                    try
                                    {
                                        form.BeginInvoke((MethodInvoker)delegate { form.ShowPanel(); });
                                    }
                                    catch { }
                                }
                            }
                        }
                    });
                    listenerThread.IsBackground = true;
                    listenerThread.Start();

                    if (options.IsStartup)
                    {
                        // 开机自启时静默到托盘，强制创建句柄以便接收事件
                        IntPtr handle = form.Handle;
                        form.StartServiceInBackgroundOnStartup();
                        Application.Run();
                    }
                    else
                    {
                        Application.Run(form);
                    }

                    stopListener = true;
                    showEvent.Set();
                    GC.KeepAlive(mutex);
                }
            }
        }
    }
}
