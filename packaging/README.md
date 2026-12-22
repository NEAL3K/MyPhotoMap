# MyPhotoMap Windows 打包说明

此目录存放 Windows 安装包与控制程序的源码和脚本（对应 Issue #119）。

## 目录结构

- `assets/`：应用图标（`mpm-icon.ico`、各尺寸 PNG、`mpm-icon-full.png`）
- `launcher/`：.NET Framework 4.8 WinForms 控制程序 `MyPhotoMap.exe`（使用系统自带 `csc.exe` 编译，无需额外安装 .NET SDK）
- `installer/MyPhotoMap.iss`：Inno Setup 6 安装向导脚本（含数据存放位置选择与写权限检测、快捷方式、卸载保留数据）
- `build-package.mjs`：一条命令组装完整程序目录、生成轻量增量更新包 zip、`update-manifest.json` 和 Release 说明模板
- `secret-guard.mjs`：打包时不让密钥进包（网页构建不带密钥，出包前扫描）
- `serve-update.mjs`：发布前验证更新用的本机更新源
- `licenses.mjs`：把许可文本收进安装包和更新包，缺任何一份就停止打包
- `licenses/`：依赖包里没有自带、需要从官方来源补的许可文本（来源见目录里的 `README.md`）

发布新版本的步骤见 [docs/install.md](../docs/install.md) 第 7 节。

## 常用命令

试组装（输出到指定临时目录，不生成正式安装包）：

```powershell
node packaging/build-package.mjs --out "$env:TEMP\mpm-pkg-test"
```

仅生成某版本的轻量更新包和清单（用于热更新或本地模拟）：

```powershell
node packaging/build-package.mjs --out "$env:TEMP\mpm-update-test" --version 0.1.1 --notes "示例更新 1|示例更新 2" --skip-deps --skip-web-build --update-url-base "http://127.0.0.1:18080"
```

编译安装向导（需要已安装 Inno Setup 6）：

```powershell
node packaging/build-package.mjs --compile-installer --notes "更新说明 1|更新说明 2"
```

## 控制程序启动参数

- `--data-dir <路径>`：覆盖数据文件夹位置
- `--update-url <URL>`：覆盖检查更新的清单地址（默认指向 `NEAL3K/MyPhotoMap` 的 latest release）
- `--port <端口>`：覆盖首选端口（默认 `5280`，被占用时自动换空闲端口）
- `--startup`：开机自启时静默运行到托盘
- `--no-open`：启动后不自动打开浏览器
- `--instance-id <ID>`：隔离单实例互斥锁（多实例测试用）
