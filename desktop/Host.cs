using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class Program {
    internal static string Root, Session = Guid.NewGuid().ToString();
    internal static bool Smoke;
    internal static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [STAThread] static int Main(string[] args) {
        Root = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, ".."));
        Smoke = Array.IndexOf(args, "--smoke-test") >= 0;
        try {
            var package = Read(Path.Combine(Root,"package.json"));
            if (Convert.ToString(package["name"]) != "anime-paint-studio") throw new Exception("请从完整安装目录启动程序。");
            foreach (string name in new[]{"tmp","data"}) Directory.CreateDirectory(Path.Combine(Root,name));
            foreach (string name in new[]{"TEMP","TMP","TMPDIR"}) Environment.SetEnvironmentVariable(name,Path.Combine(Root,"tmp"));
            string key; using(var sha=SHA256.Create()) key=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(Root.ToLowerInvariant()))).Replace("-","");
            bool fresh; using(var mutex = new Mutex(true,"Local\\HoutuStudio_"+key,out fresh)) {
                if(!fresh && Array.IndexOf(args,"--shutdown")>=0) {try{var record=Read(Path.Combine(Root,"data/desktop-session.json"));var pid=Convert.ToInt32(record["pid"]);Write(Path.Combine(Root,"data/desktop-close-request.json"),new{sessionId=Convert.ToString(record["sessionId"])});for(int i=0;i<200;i++){try{Process.GetProcessById(pid);}catch{return 0;}try{var response=Read(Path.Combine(Root,"data/desktop-close-result.json"));if(Convert.ToString(response["sessionId"])==Convert.ToString(record["sessionId"])&&Convert.ToString(response["status"])=="busy")return 2;}catch{}Thread.Sleep(100);}return 1;}catch{return 1;}}
                if(fresh && Array.IndexOf(args,"--shutdown")>=0)return 0;
                if(!fresh) { try {var record=Read(Path.Combine(Root,"data/desktop-session.json"));var process=Process.GetProcessById(Convert.ToInt32(record["pid"]));if(String.Equals(process.MainModule.FileName,Application.ExecutablePath,StringComparison.OrdinalIgnoreCase)){ShowWindow(process.MainWindowHandle,9);SetForegroundWindow(process.MainWindowHandle);}}catch{}return 0; }
                Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new StudioWindow());
            }
            return 0;
        } catch(Exception error) { if(Smoke) Write(Path.Combine(Root,"tmp/desktop-smoke.json"),new{result="FAIL",error=error.Message});else MessageBox.Show(error.Message,"厚涂小站",MessageBoxButtons.OK,MessageBoxIcon.Error); return 1; }
    }
    internal static Dictionary<string,object> Read(string file) {return Json.Deserialize<Dictionary<string,object>>(File.ReadAllText(file,Encoding.UTF8));}
    internal static void Write(string file,object value) { Directory.CreateDirectory(Path.GetDirectoryName(file));string temporary=file+"."+Guid.NewGuid().ToString()+".tmp";File.WriteAllText(temporary,Json.Serialize(value),new UTF8Encoding(false));if(File.Exists(file))File.Delete(file);File.Move(temporary,file); }
}

internal sealed class StudioWindow : Form {
    readonly WebView2 view=new WebView2();
    readonly Label message=new Label();
    readonly StatusStrip exportsBar=new StatusStrip();
    readonly ToolStripStatusLabel exportText=new ToolStripStatusLabel();
    readonly ToolStripStatusLabel exportFolder=new ToolStripStatusLabel("打开导出目录"){IsLink=true};
    readonly NotifyIcon tray=new NotifyIcon();
    readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();
    readonly HttpClient http=new HttpClient(new HttpClientHandler{UseProxy=false});
    string origin,instance,csrf,smokePhase="startup",lastExportFolder; bool busy,allowClose,checking,ownedServer,exiting,exportInFlight;
    Dictionary<string,object> health;
    public StudioWindow() {
        Text="厚涂小站";Width=1440;Height=960;MinimumSize=new Size(920,650);StartPosition=FormStartPosition.CenterScreen;
        AutoScaleMode=AutoScaleMode.Dpi;Font=new Font("Microsoft YaHei UI",10);Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        message.Text="正在打开厚涂小站…\n照片与工作流保存在本机。";message.TextAlign=ContentAlignment.MiddleCenter;message.Dock=DockStyle.Fill;message.BackColor=Color.FromArgb(247,246,242);message.ForeColor=Color.FromArgb(44,47,45);
        view.Dock=DockStyle.Fill;view.Visible=false;Controls.Add(view);Controls.Add(message);exportsBar.Items.Add(exportText);exportsBar.Items.Add(exportFolder);
        lastExportFolder=ReadExportFolder();exportFolder.Enabled=Directory.Exists(lastExportFolder);
        exportFolder.Click+=(s,e)=>{try{Process.Start(new ProcessStartInfo(lastExportFolder){UseShellExecute=true});}catch(Exception error){exportText.Text="无法打开导出目录 · "+error.Message;}};
        Controls.Add(exportsBar);exportsBar.Visible=false;
        var menu=new ContextMenuStrip();menu.Items.Add("打开厚涂小站",null,(s,e)=>Restore());menu.Items.Add("检查更新",null,(s,e)=>{Restore();if(origin!=null)view.CoreWebView2.Navigate(origin+"/settings/#software-updates");});menu.Items.Add("退出程序",null,async(s,e)=>await Exit());
        tray.Icon=Icon;tray.Text="厚涂小站";tray.ContextMenuStrip=menu;tray.DoubleClick+=(s,e)=>Restore();
        http.Timeout=TimeSpan.FromSeconds(2);timer.Interval=1500;timer.Tick+=async(s,e)=>await Tick();
        Shown+=async(s,e)=>await Start();FormClosing+=Closing;FormClosed+=(s,e)=>{timer.Stop();tray.Dispose();view.Dispose();http.Dispose();try{var record=Program.Read(Path.Combine(Program.Root,"data/desktop-session.json"));if(Convert.ToString(record["sessionId"])==Program.Session)File.Delete(Path.Combine(Program.Root,"data/desktop-session.json"));}catch{}};
    }
    void Restore(){Show();WindowState=FormWindowState.Normal;Activate();tray.Visible=false;}
    bool Own(string url){Uri u;return origin!=null&&Uri.TryCreate(url,UriKind.Absolute,out u)&&u.GetLeftPart(UriPartial.Authority)==origin;}
    void External(string url){Uri u;if(Uri.TryCreate(url,UriKind.Absolute,out u)&&u.Scheme=="https"&&String.IsNullOrEmpty(u.UserInfo))try{Process.Start(new ProcessStartInfo(u.AbsoluteUri){UseShellExecute=true});}catch{MessageBox.Show("无法打开系统浏览器，请检查默认浏览器设置。","厚涂小站");}}
    async Task Start(){
        try{
            string runtime=CoreWebView2Environment.GetAvailableBrowserVersionString();
            if(String.IsNullOrEmpty(runtime))throw new WebView2RuntimeNotFoundException();
            ownedServer=!await Registered();
            var start=new ProcessStartInfo(Path.Combine(Program.Root,"runtime/node.exe"),"\""+Path.Combine(Program.Root,"launcher.mjs")+"\" --no-open") {WorkingDirectory=Program.Root,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};
            using(var child=Process.Start(start)){var output=child.StandardOutput.ReadToEndAsync();var errors=child.StandardError.ReadToEndAsync();await Task.Run(()=>child.WaitForExit());await output;string error=await errors;if(child.ExitCode!=0)throw new Exception("本机服务未能启动。"+error);}
            if(!await Registered())throw new Exception("本机服务尚未就绪，请重新打开程序。");
            Program.Write(Path.Combine(Program.Root,"data/desktop-session.json"),new{schemaVersion=1,pid=Process.GetCurrentProcess().Id,sessionId=Program.Session,root=Program.Root});
            var environment=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Program.Root,"data/desktop-webview"));
            await view.EnsureCoreWebView2Async(environment);
            var core=view.CoreWebView2;core.Settings.AreHostObjectsAllowed=false;core.Settings.IsWebMessageEnabled=true;core.Settings.IsStatusBarEnabled=false;core.Settings.AreDevToolsEnabled=Program.Smoke;core.Settings.AreBrowserAcceleratorKeysEnabled=false;core.Settings.IsZoomControlEnabled=true;
            // Keep the existing default directory available for the first Save As dialog.
            // A selected destination is never created until that dialog returns OK.
            Directory.CreateDirectory(Path.Combine(Program.Root,"data","exports"));
            await core.AddScriptToExecuteOnDocumentCreatedAsync("window.houtuDesktopExports=true;window.houtuDesktopExportProtocol=1;");
            core.WebMessageReceived+=ExportMessage;
            core.DownloadStarting+=ExportStarted;
            core.NavigationStarting+=(s,e)=>{if(!Own(e.Uri)){e.Cancel=true;if(e.IsUserInitiated||e.Uri.StartsWith("https://auth.openai.com/",StringComparison.Ordinal))External(e.Uri);}};
            core.FrameNavigationStarting+=(s,e)=>{if(!Own(e.Uri)&&e.Uri!="about:blank")e.Cancel=true;};
            core.NewWindowRequested+=(s,e)=>{e.Handled=true;if(Own(e.Uri))core.Navigate(e.Uri);else External(e.Uri);};
            core.PermissionRequested+=(s,e)=>e.State=CoreWebView2PermissionState.Deny;
            core.NavigationCompleted+=async(s,e)=>{if(!e.IsSuccess)return;view.Visible=true;message.Visible=false;if(Program.Smoke)await Smoke();};
            core.ProcessFailed+=(s,e)=>{message.Text="图片窗口已停止。关闭后重新打开程序即可恢复已保存的工作流。";message.Visible=true;view.Visible=false;};
            core.Navigate(origin+"/workbench/");timer.Start();
        }catch(WebView2RuntimeNotFoundException){
            if(Program.Smoke){Failure("WebView2 Runtime is missing");return;}
            message.Text="需要安装 Microsoft WebView2 才能打开图片工作台。\n照片和账号仍保存在本机。";
            var button=new Button{Text="安装组件并继续",AutoSize=true,Anchor=AnchorStyles.None};Controls.Add(button);button.Location=new Point((ClientSize.Width-button.Width)/2,ClientSize.Height/2+55);button.BringToFront();
            button.Click+=async(s,e)=>{button.Enabled=false;try{var p=Process.Start(new ProcessStartInfo(Path.Combine(Program.Root,"runtime/MicrosoftEdgeWebview2Setup.exe"),"/silent /install"){UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Program.Root});await Task.Run(()=>p.WaitForExit());if(p.ExitCode!=0)throw new Exception("组件安装尚未完成，请检查网络后重试。");Controls.Remove(button);await Start();}catch(Exception error){MessageBox.Show(error.Message,"厚涂小站");button.Enabled=true;}};
        }catch(Exception error){if(Program.Smoke)Failure(error.Message);else message.Text="暂时无法打开工作台\n\n"+error.Message+"\n\n请重新打开程序，或查看 data 中的本机日志。";}
    }
    async Task<bool> Registered(){try{var record=Program.Read(Path.Combine(Program.Root,"data/server.json"));int port=Convert.ToInt32(record["port"]);if(port<1024||port>65535)return false;string candidate="http://127.0.0.1:"+port;var h=Program.Json.Deserialize<Dictionary<string,object>>(await http.GetStringAsync(candidate+"/api/health"));if(Convert.ToString(h["app"])!="houtu-studio"||Convert.ToString(record["instanceId"])!=Convert.ToString(h["instanceId"]))return false;origin=candidate;health=h;instance=Convert.ToString(h["instanceId"]);csrf=Convert.ToString(h["csrf"]);busy=!h.ContainsKey("busy")||Convert.ToBoolean(h["busy"]);return true;}catch{return false;}}
    bool Updating(){try{var state=Program.Read(Path.Combine(Program.Root,".cache/updates/state.json"));if(Convert.ToString(state["status"])!="applying")return false;Guid id;if(!Guid.TryParse(Convert.ToString(state["id"]),out id))return false;var worker=Program.Read(Path.Combine(Program.Root,".cache/updates/"+id+"/worker.json"));string status=Convert.ToString(worker["status"]);return new[]{"waiting-for-stop","backing-up","verifying","applying","restarting"}.Contains(status);}catch{return false;}}
    bool WorkInProgress {get{return busy||exportInFlight;}}
    async Task Tick(){if(checking||exiting)return;checking=true;try{try{var request=Program.Read(Path.Combine(Program.Root,"data/desktop-close-request.json"));if(Convert.ToString(request["sessionId"])==Program.Session){if(WorkInProgress){Program.Write(Path.Combine(Program.Root,"data/desktop-close-result.json"),new{sessionId=Program.Session,status="busy"});File.Delete(Path.Combine(Program.Root,"data/desktop-close-request.json"));}else{await Exit();return;}}}catch{}if(exportInFlight)return;string previous=origin;bool registered=await Registered();if(exportInFlight)return;if(!registered){if(Updating()&&!exportInFlight){allowClose=true;Close();return;}message.Text="正在重新连接本机工作台…\n已保存的照片与步骤仍保留。";message.Visible=true;view.Visible=false;}else if(origin!=previous||!view.Visible){view.CoreWebView2.Navigate(origin+"/");}}finally{checking=false;}}
    async Task StopServer(){if(origin==null)return;await Registered();using(var request=new HttpRequestMessage(HttpMethod.Post,origin+"/api/shutdown")){request.Headers.Add("Origin",origin);request.Headers.Add("X-Paint-CSRF",csrf);request.Content=new StringContent(Program.Json.Serialize(new{instanceId=instance}),Encoding.UTF8,"application/json");var result=await http.SendAsync(request);result.EnsureSuccessStatusCode();}}
    async Task Exit(){if(exiting)return;if(exportInFlight){Restore();exportText.Text="请先完成导出保存，或取消另存对话框，再退出程序。";exportsBar.Visible=true;return;}if(busy&&MessageBox.Show("仍有图片或工作流正在处理。退出会中断当前步骤，已保存的结果会保留。\n\n停止处理并退出？","厚涂小站",MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)return;exiting=true;try{await StopServer();allowClose=true;Close();}catch(Exception error){exiting=false;MessageBox.Show("服务未能停止："+error.Message,"厚涂小站");}}
    async void Closing(object sender,FormClosingEventArgs e){if(allowClose)return;e.Cancel=true;if(WorkInProgress&&!Program.Smoke){Hide();tray.Visible=true;tray.ShowBalloonTip(3500,"厚涂小站",exportInFlight?"导出仍在保存，双击托盘图标返回。":"图片仍在后台处理，双击托盘图标返回。",ToolTipIcon.Info);return;}if(exiting)return;exiting=true;try{if(ownedServer)await StopServer();allowClose=true;Close();}catch{exiting=false;Restore();}}
    string ReadExportFolder(){
        if(Program.Smoke)return Path.Combine(Program.Root,"tmp","desktop-export-smoke");
        try{var settings=Program.Read(Path.Combine(Program.Root,"data","desktop-export-settings.json"));string folder=Convert.ToString(settings["lastFolder"]);if(Path.IsPathRooted(folder)&&Directory.Exists(folder))return Path.GetFullPath(folder);}catch{}
        return Path.Combine(Program.Root,"data","exports");
    }
    void RememberExportFolder(string target){
        lastExportFolder=Path.GetDirectoryName(target);exportFolder.Enabled=true;
        if(!Program.Smoke)Program.Write(Path.Combine(Program.Root,"data","desktop-export-settings.json"),new{schemaVersion=1,lastFolder=lastExportFolder});
    }
    bool PermittedExport(string address){
        Uri uri;if(!Own(address)||!Uri.TryCreate(address,UriKind.Absolute,out uri)||uri.UserInfo.Length!=0)return false;
        const string id="[a-f0-9-]{36}";
        var path=uri.AbsolutePath;
        return System.Text.RegularExpressions.Regex.IsMatch(path,"^/api/(?:logs/exports|studio/downloads|desktop/downloads)/"+id+"$")||
            System.Text.RegularExpressions.Regex.IsMatch(path,"^/api/image-imports/"+id+"/original$")||
            System.Text.RegularExpressions.Regex.IsMatch(path,"^/api/layers/"+id+"/project$")||
            System.Text.RegularExpressions.Regex.IsMatch(path,"^/downloads/package/"+id+"$")||
            (System.Text.RegularExpressions.Regex.IsMatch(uri.Query,@"(?:^\?|&)download(?:[=&]|$)") &&
            (System.Text.RegularExpressions.Regex.IsMatch(path,"^/api/workflows/"+id+"/assets/[a-f0-9]{64}$")||
            System.Text.RegularExpressions.Regex.IsMatch(path,"^/images/"+id+"/(?:source|result(?:-"+id+")?)\\.(?:png|jpg|webp)$")));
    }
    void ExportReceipt(string requestId,string source,string status,string name,long bytes,string detail){
        // Send only to the still-owned top-level document. The receipt contains no private filesystem path.
        if(String.IsNullOrEmpty(requestId)||view.CoreWebView2==null||!Own(source)||!Own(view.CoreWebView2.Source))return;
        try{view.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new{type="houtu-export-result",requestId=requestId,status=status,name=name,bytes=bytes,message=detail}));}catch{}
    }
    async void ExportMessage(object sender,CoreWebView2WebMessageReceivedEventArgs e){
        if(!Own(e.Source))return;
        string requestId=null;
        try{
            var data=Program.Json.Deserialize<Dictionary<string,object>>(e.TryGetWebMessageAsString());
            if(data==null||!data.ContainsKey("type")||!data.ContainsKey("url")||Convert.ToString(data["type"])!="saveExport")return;
            if(data.ContainsKey("requestId")){Guid id;if(Guid.TryParse(Convert.ToString(data["requestId"]),out id))requestId=Convert.ToString(data["requestId"]);}
            var address=Convert.ToString(data["url"]);
            if(!PermittedExport(address)){ExportReceipt(requestId,e.Source,"error",null,0,"此地址不能作为本机导出文件保存。");return;}
            await SaveLocalExport(address,data.ContainsKey("name")?Convert.ToString(data["name"]):null,requestId,e.Source);
        }catch(Exception error){string detail=ExportError(error);exportText.Text="导出失败 · "+detail;exportsBar.Visible=true;ExportReceipt(requestId,e.Source,"error",null,0,detail);}
    }
    async void ExportStarted(object sender,CoreWebView2DownloadStartingEventArgs e){
        var address=e.DownloadOperation.Uri;
        var name=Path.GetFileName(e.ResultFilePath);
        e.Handled=true;e.Cancel=true;
        if(!PermittedExport(address))return;
        await SaveLocalExport(address,name,null,null);
    }
    internal static string ExportName(string requested,string disposition,string address,string mime){
        string name=String.IsNullOrWhiteSpace(requested)?disposition:requested;
        if(String.IsNullOrWhiteSpace(name))name=Path.GetFileName(new Uri(address).AbsolutePath);
        name=(name??"").Trim('"');
        foreach(char c in Path.GetInvalidFileNameChars())name=name.Replace(c,'_');
        name=name.Trim().TrimEnd('.',' ');
        string ext=Path.GetExtension(name),type=(mime??"").ToLowerInvariant();
        string inferred=type=="image/png"?".png":type=="image/jpeg"?".jpg":type=="image/webp"?".webp":type=="image/gif"?".gif":type=="image/tiff"?".tiff":type=="image/bmp"?".bmp":type=="image/svg+xml"?".svg":type=="application/zip"||type=="application/x-zip-compressed"?".zip":type=="application/json"?".json":type=="text/plain"?".txt":type=="text/csv"?".csv":type=="application/pdf"?".pdf":null;
        if(inferred==null&&new Uri(address).AbsolutePath.StartsWith("/api/logs/exports/",StringComparison.Ordinal))inferred=".zip";
        // A header filename can supply a missing extension for an octet-stream response.
        if(inferred==null&&!String.IsNullOrWhiteSpace(disposition)){
            string safeHeader=disposition.Trim('"');foreach(char c in Path.GetInvalidFileNameChars())safeHeader=safeHeader.Replace(c,'_');
            inferred=Path.GetExtension(safeHeader);
        }
        if(!String.IsNullOrEmpty(inferred)&&!System.Text.RegularExpressions.Regex.IsMatch(inferred,@"^\.[A-Za-z0-9]{1,12}$"))inferred=null;
        if(String.IsNullOrEmpty(ext))ext=String.IsNullOrEmpty(inferred)?".bin":inferred;
        else if(!String.IsNullOrEmpty(inferred)&&!(type=="image/jpeg"&&(ext.Equals(".jpeg",StringComparison.OrdinalIgnoreCase)||ext.Equals(".jpg",StringComparison.OrdinalIgnoreCase))))ext=inferred;
        string stem=Path.GetFileNameWithoutExtension(name);
        if(stem.Length==0)stem="导出文件";
        if(stem.Length>110)stem=stem.Substring(0,110);
        string device=stem.Split('.')[0].ToUpperInvariant();
        if(new[]{"CON","PRN","AUX","NUL","COM1","COM2","COM3","COM4","COM5","COM6","COM7","COM8","COM9","LPT1","LPT2","LPT3","LPT4","LPT5","LPT6","LPT7","LPT8","LPT9"}.Contains(device))stem="_"+stem;
        return stem+ext;
    }
    sealed class ExportFailure : IOException {internal ExportFailure(string detail):base(detail){}}
    internal static string ExportError(Exception error){
        // Only our own fixed messages may enter a web receipt. OS exception messages can include private paths.
        if(error is ExportFailure)return error.Message;
        if(error is UnauthorizedAccessException||error is System.Security.SecurityException)return "没有权限保存到所选位置，请选择其他文件夹。";
        if(error is OperationCanceledException)return "导出文件传输超时，请重新保存。";
        if(error is HttpRequestException)return "无法连接本机导出文件，请从原步骤重新导出。";
        if(error is IOException){
            int code=error.HResult&65535;
            if(code==32||code==33)return "所选文件正被其他程序占用，请关闭文件或使用其他名称。";
            if(code==39||code==112)return "所选磁盘空间不足，请清理空间或选择其他磁盘。";
            if(code==2||code==3)return "所选保存位置已不存在，请选择其他文件夹。";
            if(code==80||code==183)return "所选位置已出现同名文件，请重新保存并确认覆盖。";
            return "无法写入导出文件，请检查保存位置和磁盘空间后重试。";
        }
        return "导出失败，请检查保存位置后重试。";
    }
    async Task SaveLocalExport(string address,string name,string requestId,string source){
        if(exiting&&!Program.Smoke){ExportReceipt(requestId,source,"error",null,0,"程序正在退出，请重新打开后导出。");return;}
        if(exportInFlight){ExportReceipt(requestId,source,"error",null,0,"另一个导出正在保存，请完成后重试。");return;}
        exportInFlight=true;
        string temp=null;
        try{
            exportText.Text="正在准备导出文件…";exportsBar.Visible=true;
            using(var client=new HttpClient(new HttpClientHandler{UseProxy=false,AllowAutoRedirect=false})){
                client.Timeout=TimeSpan.FromMinutes(10);
                using(var response=await client.GetAsync(address,HttpCompletionOption.ResponseHeadersRead)){
                    if(response.StatusCode!=System.Net.HttpStatusCode.OK)
                        throw new ExportFailure("本机文件返回 "+(int)response.StatusCode+"，请从原步骤重新导出。");
                    var disposition=response.Content.Headers.ContentDisposition;
                    string headerName=disposition==null?null:disposition.FileNameStar??disposition.FileName;
                    string mime=response.Content.Headers.ContentType==null?null:response.Content.Headers.ContentType.MediaType;
                    name=ExportName(name,headerName,address,mime);
                    string target;bool replace=false;
                    if(Program.Smoke){
                        // Explicit smoke mode uses a private, disposable directory only; production always prompts.
                        string folder=Path.Combine(Program.Root,"tmp","desktop-export-smoke");Directory.CreateDirectory(folder);target=Path.Combine(folder,name);
                        if(File.Exists(target))throw new IOException("Smoke export already exists.");
                    }else using(var dialog=new SaveFileDialog()){
                        dialog.Title="另存导出文件";dialog.FileName=name;dialog.InitialDirectory=lastExportFolder;
                        dialog.DefaultExt=Path.GetExtension(name).TrimStart('.');dialog.AddExtension=true;
                        dialog.Filter="导出文件 (*"+Path.GetExtension(name)+")|*"+Path.GetExtension(name)+"|所有文件 (*.*)|*.*";
                        dialog.OverwritePrompt=true;dialog.CheckPathExists=true;dialog.ValidateNames=true;dialog.RestoreDirectory=true;
                        if(dialog.ShowDialog(this)!=DialogResult.OK){exportText.Text="已取消保存";ExportReceipt(requestId,source,"cancelled",name,0,"已取消保存。");return;}
                        target=Path.GetFullPath(dialog.FileName);replace=File.Exists(target);
                    }
                    exportText.Text="正在保存 "+Path.GetFileName(target)+"…";
                    temp=Path.Combine(Path.GetDirectoryName(target),".houtu-"+Guid.NewGuid().ToString("N")+".part");
                    using(var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None,65536,true))
                    using(var input=await response.Content.ReadAsStreamAsync())
                        await input.CopyToAsync(output);
                    long bytes=new FileInfo(temp).Length;
                    if(response.Content.Headers.ContentLength.HasValue&&response.Content.Headers.ContentLength.Value!=bytes)
                        throw new ExportFailure("导出文件不完整，请重新保存。");
                    IEnumerable<string> hashes;
                    if(response.Headers.TryGetValues("X-Houtu-Content-SHA256",out hashes)){
                        string actual;
                        using(var sha=SHA256.Create())using(var file=File.OpenRead(temp))
                            actual=BitConverter.ToString(sha.ComputeHash(file)).Replace("-","");
                        if(!String.Equals(actual,hashes.FirstOrDefault(),StringComparison.OrdinalIgnoreCase))
                            throw new ExportFailure("导出文件校验失败，请重新保存。");
                    }
                    // Same-directory moves/replacements are atomic on supported Windows filesystems.
                    // Never delete the old target as a fallback, or overwrite a file that appeared after selection.
                    if(replace)File.Replace(temp,target,null);else File.Move(temp,target);
                    temp=null;
                    string settingsWarning=null;
                    try{RememberExportFolder(target);}catch{settingsWarning="（未能记住此目录）";}
                    exportText.Text="已保存 "+Path.GetFileName(target)+settingsWarning;
                    ExportReceipt(requestId,source,"saved",Path.GetFileName(target),bytes,"已保存。");
                }
            }
        }catch(Exception error){string detail=ExportError(error);exportText.Text="导出失败 · "+detail;ExportReceipt(requestId,source,"error",name,0,detail);}
        finally{if(temp!=null)try{File.Delete(temp);}catch{}exportInFlight=false;}
    }
    async Task ProbeExport(string kind,string name,string script){
        smokePhase="download-"+kind;
        string file=Path.Combine(Program.Root,"tmp/desktop-export-smoke",name);
        if(File.Exists(file))throw new IOException("Smoke output already exists: "+name);
        await view.CoreWebView2.ExecuteScriptAsync(script);
        for(int i=0;i<160&&!File.Exists(file);i++)await Task.Delay(100);
        if(!File.Exists(file))throw new IOException(kind+": "+exportText.Text);
        if(new FileInfo(file).Length==0)throw new IOException(kind+" is empty");
        File.AppendAllText(Path.Combine(Program.Root,"tmp/export-smoke.txt"),kind+"=Completed"+Environment.NewLine);
    }
    async Task ProbeExports(){
        smokePhase="logs-export-request";
        // Archive creation has its own deadline; health polling remains short.
        using(var exportHttp=new HttpClient(new HttpClientHandler{UseProxy=false}))
        using(var request=new HttpRequestMessage(HttpMethod.Post,origin+"/api/logs/export")){
            exportHttp.Timeout=TimeSpan.FromSeconds(30);
            request.Headers.Add("Origin",origin);request.Headers.Add("X-Paint-CSRF",csrf);
            request.Content=new StringContent("{}",Encoding.UTF8,"application/json");
            using(var response=await exportHttp.SendAsync(request)){
                response.EnsureSuccessStatusCode();
                var receipt=Program.Json.Deserialize<Dictionary<string,object>>(await response.Content.ReadAsStringAsync());
                await ProbeExport("logs",Convert.ToString(receipt["name"]),"(()=>{let a=document.createElement('a');a.href="+Program.Json.Serialize(receipt["downloadUrl"])+";a.download="+Program.Json.Serialize(receipt["name"])+";document.body.append(a);a.click();a.remove();})()");
            }
        }
        string name="export-probe-"+Guid.NewGuid().ToString("N")+".png";
        await ProbeExport("blob",name,"(()=>{let c=document.createElement('canvas');c.width=3;c.height=2;c.toBlob(b=>{let a=document.createElement('a');a.href=URL.createObjectURL(b);a.download="+Program.Json.Serialize(name)+";a.click();});})()");
        string photo=Path.Combine(Program.Root,"tmp","private-export-probe.jpg");
        if(File.Exists(photo)){
            var bytes=File.ReadAllBytes(photo);
            if(bytes.Length>8*1024*1024)throw new IOException("Private export fixture is too large for the desktop smoke");
            int width,height;
            using(var image=Image.FromFile(photo)){width=image.Width;height=image.Height;}
            var core=view.CoreWebView2;
            string stem="private-export-probe-"+Guid.NewGuid().ToString("N");
            string input="(()=>{let a=Uint8Array.from(atob("+Program.Json.Serialize(Convert.ToBase64String(bytes))+"),c=>c.charCodeAt(0));let d=new DataTransfer();d.items.add(new File([a],"+Program.Json.Serialize(stem+".jpg")+",{type:'image/jpeg'}));let f=document.querySelector('#file');f.files=d.files;f.dispatchEvent(new Event('change',{bubbles:true}));})()";
            await core.ExecuteScriptAsync(input);
            await WaitExportUi("!!document.querySelector('#docName')&&document.querySelector('#docName').textContent==="+Program.Json.Serialize(stem+".jpg")+"&&!document.querySelector('#export').disabled");
            foreach(string ext in new[]{"png","jpg"}){
                await core.ExecuteScriptAsync("document.querySelector('#export').click()");
                await WaitExportUi("!!document.querySelector('#doExport')");
                string file=stem+"-成片."+ext;
                string mime=ext=="png"?"image/png":"image/jpeg";
                await ProbeExport("sample-"+ext,file,"(()=>{document.querySelector('#exportFormat').value='"+mime+"';document.querySelector('#doExport').click();})()");
                using(var image=Image.FromFile(Path.Combine(Program.Root,"tmp/desktop-export-smoke",file))){
                    if(image.Width!=width||image.Height!=height)throw new IOException("Private image dimensions changed");
                    var kind=ext=="png"?System.Drawing.Imaging.ImageFormat.Png:System.Drawing.Imaging.ImageFormat.Jpeg;
                    if(!image.RawFormat.Equals(kind))throw new IOException("Private image format changed");
                }
            }
        }
    }
    async Task WaitExportUi(string expression){
        for(int i=0;i<150;i++){
            if(await view.CoreWebView2.ExecuteScriptAsync(expression)=="true")return;
            await Task.Delay(100);
        }
        throw new IOException("Desktop export controls did not become ready");
    }
    async Task Smoke(){
        if(exiting)return;
        exiting=true;
        string failure=null;
        try{
            smokePhase="workbench-dom";
            string raw=await view.CoreWebView2.ExecuteScriptAsync("JSON.stringify({url:location.href,file:!!document.querySelector('#file')&&!!document.querySelector('#stage')&&!!document.querySelector('[data-section=ai]')})");
            var result=Program.Json.Deserialize<Dictionary<string,object>>(Program.Json.Deserialize<string>(raw));
            if(!Own(Convert.ToString(result["url"]))||!Convert.ToBoolean(result["file"]))throw new IOException("Workbench DOM missing");
            smokePhase="capture-preview";
            using(var file=File.Create(Path.Combine(Program.Root,"tmp/desktop-smoke.png")))
                await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file);
            await ProbeExports();
        }catch(Exception error){failure=error.ToString();}
        if(ownedServer)try{await StopServer();}catch{}
        if(failure!=null){Failure(failure);return;}
        Program.Write(Path.Combine(Program.Root,"tmp/desktop-smoke.json"),new{downloadsVerified=true,result="PASS",nativeWindow=true,webview2=true,localServer=true,profile=Path.Combine(Program.Root,"data/desktop-webview"),aiGenerations=0});
        allowClose=true;
        Close();
    }
    void Failure(string error){Program.Write(Path.Combine(Program.Root,"tmp/desktop-smoke.json"),new{result="FAIL",phase=smokePhase,error=error});allowClose=true;Close();}
}
