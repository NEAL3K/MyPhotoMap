# 安装与更新（Windows）

## 1. 为什么要做

原来只能在开发环境里运行：要有源码、装好依赖、手动启动后端和前端，照片数据还放在源码目录里。现在提供 Windows 安装包，装完就能用，数据单独存放，更新和卸载都不会动它。

## 2. 整体思路

软件由三部分组成：

- **后端**：扫描照片、管理数据库，并提供网页。自带运行环境，不需要另外安装。
- **网页**：平时看到的界面，由后端提供。
- **控制面板**：`MyPhotoMap.exe`。负责启动和看管后端、打开网页、检查更新，并在托盘里常驻。

启动 MyPhotoMap 就是启动控制面板，它再把后端带起来。网页只是界面，关掉网页不影响后端继续扫描；要完全停止，在控制面板或托盘菜单里选「退出」。

## 3. 安装

运行 `MyPhotoMap-Setup-<版本>.exe`。只装给当前用户，不需要管理员权限，支持 64 位 Windows。

安装时要选两个位置：

| | 默认位置 | 放什么 |
|---|---|---|
| 程序位置 | 当前用户的程序目录 | 软件本身，更新时会被替换 |
| 数据存放位置 | `%APPDATA%\MyPhotoMap` | 数据库、缩略图、预览图、日志和在设置里保存的密钥 |

- 数据文件夹会随照片数量变大，系统盘空间紧张时可以选到其他盘。安装程序会检查所选位置能不能写入。
- 再次安装时，默认沿用上次选的数据位置。
- 原照片始终留在原来的文件夹，不会被复制进数据文件夹。
- 安装包没有数字签名，Windows 可能提示「未知发布者」，点「更多信息」→「仍要运行」。

首次打开时还没有图库，画廊会引导添加照片文件夹。地图和地名需要的密钥是选填的，在「设置 → 接口与额度」里填写，见 `settings.md` 第 6 节。安装版不读取 `.env`，避免误用别处的密钥。

## 4. 控制面板

| 项目 | 作用 |
|---|---|
| 打开 MyPhotoMap | 按「打开方式」打开网页；后端没在运行时先启动 |
| 数据文件夹 | 显示数据位置，可以打开文件夹 |
| 检查更新 | 见第 5 节 |
| 开机时启动 | 登录 Windows 后在托盘里运行，不弹出控制面板和网页 |
| 启动后打开软件 | 手动启动时，后端就绪后自动打开网页。默认关闭 |
| 打开方式 | 「独立窗口」（默认）用 Edge 打开，不显示地址栏和标签页，未安装 Edge 时使用默认浏览器；「默认浏览器」在系统默认浏览器的标签页中打开 |
| 重启服务 | 重新启动后端，数据不受影响 |
| 查看日志 | 打开日志文件夹 |

- 关闭控制面板窗口只是收到托盘，服务继续运行。托盘图标单击出菜单，双击打开软件。
- 同一时间只运行一份，再次启动会唤出已有的控制面板。
- 默认地址是 `http://localhost:5280`，端口被占用时自动换一个空闲端口，以控制面板显示的地址为准。只有本机能访问。

## 5. 更新

点「检查更新」才会联网查询，软件不会自动检查，也不会自动安装。更新来自公开的发布仓库，那里只有安装包，没有源代码。

更新分两种：

- **更新包**：只替换后端和网页，体积小，在控制面板里直接完成。流程是下载 → 核对校验值 → 停止服务 → 替换 → 重新启动并核对版本。新版本启动失败时自动退回旧版本；更新中途断电，下次启动时自动修复。
- **完整安装包**：自带的运行环境或依赖有变化时，更新包不够用，控制面板会提示下载完整安装包。直接覆盖安装，数据位置保持不变。

更新包不包含控制面板本身。只改了控制面板的功能，要重新运行完整安装包才能得到。

没有网络或查询不到发布信息时，显示「暂时无法连接更新服务器」或「暂时检查不到更新」，不影响使用。

## 6. 卸载

先退出 MyPhotoMap，再到 Windows「设置 → 应用」里卸载。卸载会删除程序和开机启动项，**保留数据文件夹**，重新安装后可以接着用。确定不再需要时，手动删除数据文件夹。

## 7. 维护：发布新版本

要发两份 Release，版本号和标题一致：

| 仓库 | 写给谁 | 写什么 | 上传的文件 |
|---|---|---|---|
| 源码仓库 `NEAL3K/MyPhotoMap` | 开发者 | 开发进展：交付了什么、工作方式的变化、下一步 | 无 |
| 发布仓库 `NEAL3K/MyPhotoMap-releases` | 使用者 | 有什么功能、安装方法、安装包的 SHA-256 | 安装包、更新包、版本清单 |

写法参考两个仓库已发布的 v0.2.0。发布仓库是公开的，不要放源代码、密钥或照片。

下面的命令在仓库根目录的 PowerShell 里运行。先记下版本号：

```powershell
$v = "<版本号>"   # 不带 v
```

### 7.1 改版本号并打包

1. 修改 `server/package.json` 和 `web/package.json` 的版本号，合并到 `main`。更新是否可用只看版本号大小，不能重复使用已发布的版本号。
2. 在最新的 `main` 上打包（需要 Inno Setup 6）。说明会显示在控制面板的更新提示里：

```powershell
node packaging/build-package.mjs --compile-installer --notes "更新说明1|更新说明2"
```

产物在 `packaging/dist/`。打包脚本会自动挡住密钥：网页构建不带 `.env` 和系统环境变量里的 Mapbox 密钥；出包前再扫一遍网页和后端文件，发现 Mapbox 密钥，或本机 `web/`、`server/` 的 `.env` 里在用的密钥，就停止打包并指出是哪个文件。用 `--skip-web-build` 沿用旧的网页产物时同样会扫。

### 7.2 上传前检查

每次发布都按顺序做完。

**不要在正在日常使用 MyPhotoMap 的 Windows 账户里做**：测试安装和正式安装是同一个软件，会覆盖现有程序和记录的数据位置。在 Windows 沙盒、虚拟机或另一个 Windows 账户里做，把 `packaging/dist/`、`packaging/serve-update.mjs` 和上一个版本的安装包复制过去，下面命令里的路径按实际位置改。

1. **静默安装**新版本，数据放到一个测试文件夹：

```powershell
Start-Process ".\packaging\dist\MyPhotoMap-Setup-$v.exe" -Wait -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/DATADIR=$env:USERPROFILE\mpm-release-test"
```

2. **启动并打开网页**。静默安装不会自动启动：

```powershell
$app = "$env:LOCALAPPDATA\Programs\MyPhotoMap"
& "$app\MyPhotoMap.exe"
```

在控制面板点「打开 MyPhotoMap」，网页能打开、版本号正确。添加一个放了几张测试照片的文件夹，扫描完能看到照片。

3. **卸载后数据还在**。先在控制面板点「退出」，再静默卸载：

```powershell
Start-Process "$app\unins000.exe" -Wait -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'
Test-Path "$env:USERPROFILE\mpm-release-test\app.sqlite3"   # 应为 True
```

4. **从上一个版本实际更新到新版本**。先静默安装上一个版本：命令同第 1 步，换成它的安装包，`/DATADIR` 换一个新的测试文件夹（旧版本不一定能读新版本写过的数据）。启动后添加测试照片并扫描，然后退出。起一个本机更新源，它提供的就是即将上传的更新包：

```powershell
& "$app\runtime\node.exe" .\packaging\serve-update.mjs .\packaging\dist
```

另开一个 PowerShell 窗口，让旧版本从本机更新源检查更新：

```powershell
& "$env:LOCALAPPDATA\Programs\MyPhotoMap\MyPhotoMap.exe" --update-url http://127.0.0.1:18080/update-manifest.json
```

点「检查更新」并完成更新，版本号变成新版本，网页能打开，照片还在。如果控制面板提示要下载完整安装包（第 5 节），就退出后直接运行新版本安装包覆盖安装，再做同样的确认。

检查不通过就修好后重新打包，从第 1 步再来。

### 7.3 发布源码仓库的 Release

把开发进展写进一个文本文件，然后：

```powershell
git tag -a "v$v" -m "v$v"
git push origin "v$v"
gh release create "v$v" -R NEAL3K/MyPhotoMap --verify-tag --title "v$v · <标题>" --notes-file <开发进展.md>
```

### 7.4 发布安装包

先取安装包的 SHA-256，写进使用说明的末尾：

```powershell
(Get-FileHash ".\packaging\dist\MyPhotoMap-Setup-$v.exe" -Algorithm SHA256).Hash.ToLower()
```

```powershell
gh release create "v$v" -R NEAL3K/MyPhotoMap-releases --title "v$v · <标题>" --notes-file <使用说明.md> ".\packaging\dist\MyPhotoMap-Setup-$v.exe" ".\packaging\dist\MyPhotoMap-update-$v.zip" ".\packaging\dist\update-manifest.json"
```

三个文件缺一不可，缺少版本清单时控制面板无法识别新版本。不要标成预发布或草稿，控制面板只认最新的正式 Release。

打包参数和控制面板的启动参数见 `packaging/README.md`。

## 8. 已知限制

- 只支持 64 位 Windows。
- 安装包没有数字签名。
- 安装后不能在界面里更换数据文件夹的位置。
- 密钥以明文存在数据文件夹里，不要把整个数据文件夹发给别人。
