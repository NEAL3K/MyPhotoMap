; MyPhotoMap Windows 安装向导脚本（Inno Setup 6）
; 第二阶段安装 Inno Setup 6 后可通过以下方式编译：
;   node packaging/build-package.mjs --compile-installer
; 或直接：
;   ISCC.exe /DAppVersion=0.1.0 /DSourceDir=<MyPhotoMap-app> /DOutputDir=<out> packaging/installer/MyPhotoMap.iss

#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist\MyPhotoMap-app"
#endif
#ifndef OutputDir
  #define OutputDir "..\dist"
#endif

[Setup]
AppId={{B7A3F218-6E9D-4F31-9C45-2C8E4B7A119D}
AppName=MyPhotoMap
AppVersion={#AppVersion}
AppPublisher=MyPhotoMap
DefaultDirName={localappdata}\Programs\MyPhotoMap
DefaultGroupName=MyPhotoMap
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=MyPhotoMap-Setup-{#AppVersion}
SetupIconFile=..\assets\mpm-icon.ico
UninstallDisplayIcon={app}\MyPhotoMap.exe
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=yes
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "chinesesimp"; MessagesFile: "ChineseSimplified.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "快捷方式："

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\MyPhotoMap"; Filename: "{app}\MyPhotoMap.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\MyPhotoMap"; Filename: "{app}\MyPhotoMap.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Registry]
; 记录用户安装时选择的数据文件夹位置（卸载时不删除，方便升级保留）
Root: HKCU; Subkey: "Software\MyPhotoMap"; ValueType: string; ValueName: "DataDir"; ValueData: "{code:GetDataDir}"

[Run]
Filename: "{app}\MyPhotoMap.exe"; Description: "启动 MyPhotoMap"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; 清理运行期热更新可能产生的备份与暂存目录，保留用户的数据文件夹
Type: filesandordirs; Name: "{app}\app.prev"
Type: filesandordirs; Name: "{app}\app.staging"
Type: filesandordirs; Name: "{app}\app.failed"
Type: filesandordirs; Name: "{app}\updates"
Type: files; Name: "{app}\install-config.json"

[Code]
var
  DataDirPage: TInputDirWizardPage;

function GetDefaultDataDir(): string;
var
  ParamDir, Saved: string;
begin
  // 支持静默安装通过 /DATADIR="D:\MyPhotoMapData" 指定数据目录
  ParamDir := Trim(ExpandConstant('{param:DATADIR|}'));
  if ParamDir <> '' then
    Result := ParamDir
  else if RegQueryStringValue(HKEY_CURRENT_USER, 'Software\MyPhotoMap', 'DataDir', Saved) and (Trim(Saved) <> '') then
    Result := Saved
  else
    Result := ExpandConstant('{userappdata}\MyPhotoMap');
end;

function GetDataDir(Param: string): string;
begin
  if DataDirPage <> nil then
    Result := Trim(DataDirPage.Values[0])
  else
    Result := GetDefaultDataDir();
end;

function TestDirWritable(DirPath: string): Boolean;
var
  CheckDir, ProbeFile: string;
  CreatedDir: Boolean;
begin
  Result := False;
  CheckDir := RemoveBackslashUnlessRoot(Trim(DirPath));
  if CheckDir = '' then Exit;

  CreatedDir := False;
  if not DirExists(CheckDir) then
  begin
    if ForceDirectories(CheckDir) then
      CreatedDir := True
    else
      Exit;
  end;

  // 避免在 Pascal Script 中给 GetDateTimeString 传入 Char 导致运行期 Type Mismatch
  ProbeFile := AddBackslash(CheckDir) + '.mpm-write-test.tmp';
  if SaveStringToFile(ProbeFile, 'ok', False) then
  begin
    DeleteFile(ProbeFile);
    Result := True;
  end;

  if CreatedDir and Result then
    RemoveDir(CheckDir);
end;

function JsonEscape(S: string): string;
begin
  Result := S;
  StringChangeEx(Result, '\', '\\', True);
  StringChangeEx(Result, '"', '\"', True);
end;

procedure InitializeWizard();
begin
  DataDirPage := CreateInputDirPage(
    wpSelectDir,
    '数据存放位置',
    '选择数据库、缩略图和预览图的保存位置',
    '更新或卸载软件时不会删除这里的数据。请确保所选文件夹具有写入权限。',
    False,
    '新建文件夹'
  );
  DataDirPage.Add('数据文件夹：');
  DataDirPage.Values[0] := GetDefaultDataDir();
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  SelectedDir: string;
begin
  Result := True;
  if CurPageID = DataDirPage.ID then
  begin
    SelectedDir := Trim(DataDirPage.Values[0]);
    if SelectedDir = '' then
    begin
      MsgBox('请选择数据文件夹位置。', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    if not TestDirWritable(SelectedDir) then
    begin
      MsgBox('所选数据文件夹没有写入权限或无法创建：' + #13#10 + SelectedDir + #13#10 + '请选择其他位置。', mbError, MB_OK);
      Result := False;
      Exit;
    end;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ConfigPath, JsonText: string;
begin
  if CurStep = ssPostInstall then
  begin
    ConfigPath := ExpandConstant('{app}\install-config.json');
    JsonText := '{' + #13#10 + '  "dataDir": "' + JsonEscape(GetDataDir('')) + '"' + #13#10 + '}' + #13#10;
    SaveStringToFile(ConfigPath, JsonText, False);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
  begin
    // 卸载时仅清理开机自启项，保留数据文件夹和 DataDir 记录
    RegDeleteValue(HKEY_CURRENT_USER, 'Software\Microsoft\Windows\CurrentVersion\Run', 'MyPhotoMap');
  end;
end;
