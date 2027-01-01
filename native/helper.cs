// Codemef desktop helper: a long-lived process that reads one JSON request per
// line on stdin and writes one JSON reply per line on stdout.
// Built with the C# 5 compiler that ships with Windows, so no SDK is needed.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

static class Native
{
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public int data; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
    [StructLayout(LayoutKind.Sequential)]
    public struct GUITHREADINFO { public int size; public uint flags; public IntPtr active, focus, capture, menu, moveSize, caret; public RECT caretRect; }
    public delegate bool EnumProc(IntPtr h, IntPtr l);

    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] i, int size);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")] public static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, string l, uint flags, uint ms, out IntPtr result);
    [DllImport("winmm.dll")] public static extern uint timeBeginPeriod(uint ms);
    [DllImport("winmm.dll")] public static extern uint timeEndPeriod(uint ms);
    [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int size);
}

// Asks the Windows audio system which programs are recording. Method order follows the Windows headers.
static class Recording
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class DeviceEnumerator { }
    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDeviceEnumerator { [PreserveSig] int EnumAudioEndpoints(int flow, int state, out IDevices list); }
    [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDevices { [PreserveSig] int GetCount(out int n); [PreserveSig] int Item(int i, out IDevice d); }
    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDevice { [PreserveSig] int Activate(ref Guid id, int context, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
    [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISessionManager { [PreserveSig] int Skip1(); [PreserveSig] int Skip2(); [PreserveSig] int GetSessionEnumerator(out ISessions s); }
    [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISessions { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetSession(int i, out ISession s); }
    [Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISession
    {
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int S1(); [PreserveSig] int S2(); [PreserveSig] int S3(); [PreserveSig] int S4(); [PreserveSig] int S5();
        [PreserveSig] int S6(); [PreserveSig] int S7(); [PreserveSig] int S8(); [PreserveSig] int S9(); [PreserveSig] int S10();
        [PreserveSig] int GetProcessId(out int pid);
    }

    public static bool By(string process)
    {
        IDevices devices;
        if (((IDeviceEnumerator)new DeviceEnumerator()).EnumAudioEndpoints(1, 1, out devices) != 0) return false; // active microphones
        int count;
        devices.GetCount(out count);
        for (int i = 0; i < count; i++)
        {
            IDevice device; object o; ISessions sessions; int n;
            var id = new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
            if (devices.Item(i, out device) != 0 || device.Activate(ref id, 23, IntPtr.Zero, out o) != 0) continue;
            if (((ISessionManager)o).GetSessionEnumerator(out sessions) != 0) continue;
            sessions.GetCount(out n);
            for (int j = 0; j < n; j++)
            {
                ISession s; int state, pid;
                if (sessions.GetSession(j, out s) != 0 || s.GetState(out state) != 0 || state != 1) continue;
                s.GetProcessId(out pid);
                try { if (Process.GetProcessById(pid).ProcessName == process) return true; } catch (ArgumentException) { }
            }
        }
        return false;
    }
}

class HelperException : Exception { public HelperException(string m) : base(m) { } }

static class Program
{
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    static readonly Dictionary<int, AutomationElement> Current = new Dictionary<int, AutomationElement>();
    static Dictionary<int, AutomationElement> previous = new Dictionary<int, AutomationElement>();
    static int nextId = 1;
    static int ownerPid;

    static void Main(string[] args)
    {
        if (args.Length > 0) int.TryParse(args[0], out ownerPid);
        var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        // Worker threads are MTA, as UI Automation clients should be.
        var t = new Thread(() =>
        {
            string line;
            while ((line = input.ReadLine()) != null)
            {
                if (line.Length == 0) continue;
                var reply = new Dictionary<string, object>();
                try
                {
                    var req = Json.Deserialize<Dictionary<string, object>>(line);
                    reply["id"] = req["id"];
                    reply["result"] = Handle((string)req["cmd"], new Args(req));
                }
                catch (HelperException e) { reply["error"] = e.Message; }
                catch (ElementNotAvailableException) { reply["error"] = "That element is gone. Read the screen again."; }
                catch (Exception e) { reply["error"] = e.GetType().Name + ": " + e.Message; }
                output.WriteLine(Json.Serialize(reply));
            }
        });
        t.SetApartmentState(ApartmentState.MTA);
        t.Start();
        t.Join();
    }

    class Args
    {
        readonly Dictionary<string, object> d;
        public Args(Dictionary<string, object> x) { d = x; }
        public bool Has(string k) { return d.ContainsKey(k) && d[k] != null; }
        public string Str(string k) { return Has(k) ? Convert.ToString(d[k]) : ""; }
        public int Int(string k, int def) { return Has(k) ? Convert.ToInt32(d[k]) : def; }
        public long Long(string k) { return Has(k) ? Convert.ToInt64(d[k]) : 0; }
        public bool Bool(string k) { return Has(k) && Convert.ToBoolean(d[k]); }
    }

    static object Handle(string cmd, Args a)
    {
        switch (cmd)
        {
            case "ping": return "pong";
            case "apps": return Apps();
            case "launch": Launch(a.Str("appId")); return true;
            case "openUrl": return OpenUrl(a.Str("url"), a.Str("browser"));
            case "browserWindow": return BrowserWindow(a.Str("browser"), new IntPtr(a.Long("hwnd")));
            case "front": return Front(new IntPtr(a.Long("hwnd")));
            case "windows": return Windows();
            case "active": return Describe(Target());
            case "focus": Focus(new IntPtr(a.Long("hwnd"))); return Describe(new IntPtr(a.Long("hwnd")));
            case "window": WindowAction(a); return true;
            case "snapshot": return Snapshot();
            case "screenshot": return Screenshot(a.Int("maxWidth", 1280));
            case "info": return Info(Find(a.Int("element", 0)));
            case "at": return Info(AutomationElement.FromPoint(new System.Windows.Point(a.Int("x", 0), a.Int("y", 0))));
            case "focused": return Field(AutomationElement.FocusedElement);
            case "click": return Click(a);
            case "clickAt": Expect(a); MouseClick(a.Int("x", 0), a.Int("y", 0), a.Str("button"), a.Bool("double")); return "pointer";
            case "focusElement": Expect(a); FocusElement(Find(a.Int("element", 0))); return true;
            case "type": return TypeText(a);
            case "holds": return Holds(a.Str("text"));
            case "key": Expect(a); Key(a.Str("keys")); return true;
            case "voice": return Voice(a.Bool("on"), new IntPtr(a.Long("hwnd")));
            case "scroll": Expect(a); Scroll(a); return true;
        }
        throw new HelperException("Unknown command " + cmd);
    }

    // ---- windows ----

    static uint PidOf(IntPtr h) { uint p; Native.GetWindowThreadProcessId(h, out p); return p; }

    static bool IsAppWindow(IntPtr h)
    {
        if (!Native.IsWindowVisible(h) || PidOf(h) == ownerPid) return false;
        if ((Native.GetWindowLong(h, -20) & 0x80) != 0) return false; // tool window
        int cloaked;
        if (Native.DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return false;
        return Title(h).Length > 0 && ClassOf(h) != "Progman";
    }

    static string Title(IntPtr h) { var s = new StringBuilder(512); Native.GetWindowText(h, s, 512); return s.ToString(); }
    static string ClassOf(IntPtr h) { var s = new StringBuilder(256); Native.GetClassName(h, s, 256); return s.ToString(); }

    static List<IntPtr> AppWindows()
    {
        var list = new List<IntPtr>();
        Native.EnumWindows((h, l) => { if (IsAppWindow(h)) list.Add(h); return true; }, IntPtr.Zero);
        return list;
    }

    static object Windows() { return AppWindows().Select(h => Describe(h)).ToList(); }

    // The window the user means: the foreground one, or the next one down if ours is in front.
    static IntPtr Target()
    {
        var f = Native.GetForegroundWindow();
        if (f != IntPtr.Zero && PidOf(f) != ownerPid) return f;
        return AppWindows().FirstOrDefault(h => !Native.IsIconic(h));
    }

    static Dictionary<string, object> Describe(IntPtr h)
    {
        var d = new Dictionary<string, object>();
        d["hwnd"] = h.ToInt64();
        d["title"] = h == IntPtr.Zero ? "" : Title(h);
        string p = "";
        try { if (h != IntPtr.Zero) p = Process.GetProcessById((int)PidOf(h)).ProcessName; } catch (Exception) { }
        d["process"] = p;
        d["minimized"] = h != IntPtr.Zero && Native.IsIconic(h);
        return d;
    }

    static void Focus(IntPtr h)
    {
        if (Native.IsIconic(h)) Native.ShowWindow(h, 9);
        for (int i = 0; i < 5; i++)
        {
            if (Native.GetForegroundWindow() == h) return;
            // An injected key event lifts Windows' foreground lock for this process.
            Send(new[] { K(0xE8, 0, 0), K(0xE8, 0, 2) });
            Native.SetForegroundWindow(h);
            Thread.Sleep(40);
        }
        if (Native.GetForegroundWindow() != h) throw new HelperException("Windows would not bring that window to the front.");
    }

    static void WindowAction(Args a)
    {
        var h = a.Has("hwnd") ? new IntPtr(a.Long("hwnd")) : Target();
        if (h == IntPtr.Zero) throw new HelperException("No window is open.");
        switch (a.Str("action"))
        {
            case "minimize": Native.ShowWindow(h, 6); break;
            case "maximize": Native.ShowWindow(h, 3); break;
            case "restore": Native.ShowWindow(h, 9); break;
            case "close":
                if (!Native.PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero))
                    throw new HelperException("Windows did not allow that. The app may be running as administrator, so close it yourself.");
                break;
            default: throw new HelperException("Unknown window action.");
        }
    }

    // Refuse to act if the window the caller planned for is no longer in front.
    static void Expect(Args a)
    {
        if (!a.Has("hwnd")) return;
        var want = new IntPtr(a.Long("hwnd"));
        var now = Native.GetForegroundWindow();
        // Focus can flicker for a moment while windows open and close. Never act during that, only wait.
        for (int i = 0; i < 15 && now != want && PidOf(now) != ownerPid; i++) { Thread.Sleep(20); now = Native.GetForegroundWindow(); }
        if (now == want) return;
        if (PidOf(now) == ownerPid) { Focus(want); return; }
        throw new HelperException("The active window changed to \"" + Title(now) + "\". Read the screen again.");
    }

    // ---- apps ----

    static object Apps()
    {
        var list = new List<object>();
        Exception err = null;
        var t = new Thread(() =>
        {
            try
            {
                dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
                foreach (dynamic item in shell.NameSpace("shell:AppsFolder").Items())
                    list.Add(new Dictionary<string, object> { { "name", (string)item.Name }, { "appId", (string)item.Path } });
            }
            catch (Exception e) { err = e; }
        });
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        t.Join();
        if (err != null) throw err;
        return list;
    }

    static void Launch(string appId)
    {
        if (appId.Length == 0 || appId.Contains("\"")) throw new HelperException("Bad app id.");
        Process.Start(new ProcessStartInfo("explorer.exe", "\"shell:AppsFolder\\" + appId + "\"") { UseShellExecute = false });
    }

    static readonly Dictionary<string, string> Browsers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
        {"chrome","chrome"}, {"edge","msedge"}, {"firefox","firefox"}, {"brave","brave"}, {"opera","opera"}, {"vivaldi","vivaldi"}, {"avast","avastbrowser"} };

    static string ProcessOf(IntPtr h) { try { return Process.GetProcessById((int)PidOf(h)).ProcessName; } catch (ArgumentException) { return ""; } }

    // The profile picker ("Who's using Chrome?") is a browser window with no page or address bar.
    // Real windows are titled "Page - Browser". Firefox leaves the page out on a new tab, and has no picker.
    static bool HasPages(IntPtr h) { return ProcessOf(h).ToLowerInvariant() == "firefox" || Title(h).Contains(" - "); }

    // A browser window that can show a page, or null. The preferred window comes first, and if that is
    // a browser only windows of the same browser count. Otherwise the most recently used wins.
    static object BrowserWindow(string browser, IntPtr prefer)
    {
        string want = null;
        if (browser.Length > 0 && !Browsers.TryGetValue(browser, out want)) throw new HelperException("Unknown browser \"" + browser + "\".");
        if (want == null && prefer != IntPtr.Zero && Browsers.Values.Contains(ProcessOf(prefer), StringComparer.OrdinalIgnoreCase)) want = ProcessOf(prefer);
        var open = AppWindows().Where(h => HasPages(h) && (want != null ? string.Equals(ProcessOf(h), want, StringComparison.OrdinalIgnoreCase)
            : Browsers.Values.Contains(ProcessOf(h), StringComparer.OrdinalIgnoreCase))).OrderBy(h => h == prefer ? 0 : Native.IsIconic(h) ? 2 : 1).ToList();
        return open.Count > 0 ? Describe(open[0]) : null;
    }

    // Is this window in front, and has the user clicked or switched windows since the last call?
    static object Front(IntPtr h)
    {
        bool moved = false;
        foreach (int k in new[] { 0x01, 0x02, 0x09, 0x5B, 0x5C }) if (Native.GetAsyncKeyState(k) != 0) moved = true;
        return new Dictionary<string, object> { { "front", Native.GetForegroundWindow() == h }, { "moved", moved }, { "recording", Recording.By("TextInputHost") } };
    }

    // Opens a page in the named browser, or else the one used most recently.
    // Returns its process name, or "" when none is open, so the caller can use the Windows default.
    static object OpenUrl(string address, string browser)
    {
        Uri uri;
        if (!Uri.TryCreate(address, UriKind.Absolute, out uri) || (uri.Scheme != "http" && uri.Scheme != "https"))
            throw new HelperException("Only http and https addresses can be opened.");
        string want = null;
        if (browser.Length > 0 && !Browsers.TryGetValue(browser, out want)) throw new HelperException("Unknown browser \"" + browser + "\".");

        // Windows lists windows from front to back, so the first match is the most recent.
        var open = AppWindows().Where(h => want != null ? string.Equals(ProcessOf(h), want, StringComparison.OrdinalIgnoreCase)
            : Browsers.Values.Contains(ProcessOf(h), StringComparer.OrdinalIgnoreCase)).OrderBy(h => Native.IsIconic(h)).ToList();
        string exe = null;
        if (open.Count > 0)
        {
            want = ProcessOf(open[0]);
            exe = Process.GetProcessById((int)PidOf(open[0])).MainModule.FileName;
            // In front first, so the browser may keep the focus when the page opens.
            try { Focus(open[0]); } catch (HelperException) { }
        }
        else if (want != null)
        {
            foreach (var root in new[] { Microsoft.Win32.Registry.CurrentUser, Microsoft.Win32.Registry.LocalMachine })
                using (var k = root.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\" + want + ".exe"))
                    if (exe == null && k != null) exe = (k.GetValue("") as string ?? "").Trim('"');
            if (string.IsNullOrEmpty(exe) || !File.Exists(exe)) throw new HelperException("That browser is not installed.");
        }
        else return "";
        // AbsoluteUri escapes quotes and spaces, so the address stays a single argument.
        Process.Start(new ProcessStartInfo(exe, "\"" + uri.AbsoluteUri + "\"") { UseShellExecute = false });
        return want;
    }

    // ---- reading the screen ----

    static readonly HashSet<ControlType> Interactive = new HashSet<ControlType> {
        ControlType.Button, ControlType.CheckBox, ControlType.ComboBox, ControlType.Edit, ControlType.Hyperlink,
        ControlType.ListItem, ControlType.MenuItem, ControlType.RadioButton, ControlType.Slider, ControlType.Spinner,
        ControlType.SplitButton, ControlType.TabItem, ControlType.TreeItem, ControlType.Document, ControlType.DataItem };

    static object Snapshot()
    {
        var h = Target();
        var d = Describe(h);
        var items = new List<object>();
        d["elements"] = items;
        d["truncated"] = false;
        if (h == IntPtr.Zero) return d;

        AutomationElementCollection found = null;
        var t = new Thread(() =>
        {
            try
            {
                var cache = new CacheRequest { AutomationElementMode = AutomationElementMode.Full, TreeFilter = Automation.ControlViewCondition };
                foreach (var p in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty,
                    AutomationElement.IsEnabledProperty, AutomationElement.IsPasswordProperty, AutomationElement.HasKeyboardFocusProperty, ValuePattern.ValueProperty }) cache.Add(p);
                using (cache.Activate())
                    found = AutomationElement.FromHandle(h).FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
            }
            catch (Exception) { }
        });
        t.IsBackground = true;
        t.Start();
        if (!t.Join(4000)) d["timedOut"] = true;

        previous = new Dictionary<int, AutomationElement>(Current);
        Current.Clear();
        if (found == null) return d;

        int actionable = 0, text = 0;
        foreach (AutomationElement e in found)
        {
            var c = e.Cached;
            var r = c.BoundingRectangle;
            if (r.IsEmpty || r.Width < 2 || r.Height < 2) continue;
            bool act = Interactive.Contains(c.ControlType);
            string name = Clip(c.Name, 100);
            bool field = c.ControlType == ControlType.Edit || c.ControlType == ControlType.ComboBox || c.ControlType == ControlType.Document;
            if (name.Length == 0 && !field) continue;
            if (!act && c.ControlType != ControlType.Text) continue;
            if (act ? actionable >= 180 : text >= 80) { d["truncated"] = true; continue; }
            if (act) actionable++; else text++;
            int id = nextId++;
            Current[id] = e;
            var o = new Dictionary<string, object>();
            o["id"] = id;
            o["role"] = c.ControlType.ProgrammaticName.Replace("ControlType.", "").ToLowerInvariant();
            o["name"] = name;
            if (field && !c.IsPassword)
            {
                var v = e.GetCachedPropertyValue(ValuePattern.ValueProperty, true) as string;
                if (!string.IsNullOrEmpty(v)) o["value"] = Clip(v, 200);
            }
            if (c.IsPassword) o["password"] = true;
            if (!c.IsEnabled) o["disabled"] = true;
            if (c.HasKeyboardFocus) o["focused"] = true;
            items.Add(o);
        }
        return d;
    }

    static string Clip(string s, int n)
    {
        if (s == null) return "";
        s = s.Replace("\r", " ").Replace("\n", " ").Trim();
        return s.Length > n ? s.Substring(0, n) + "..." : s;
    }

    static AutomationElement Find(int id)
    {
        AutomationElement e;
        if (Current.TryGetValue(id, out e) || previous.TryGetValue(id, out e)) return e;
        throw new HelperException("Element " + id + " is not on the latest screen. Read the screen again.");
    }

    static object Info(AutomationElement e)
    {
        var d = new Dictionary<string, object>();
        if (e == null) { d["name"] = ""; d["role"] = ""; d["password"] = false; d["process"] = ""; return d; }
        var c = e.Current;
        d["name"] = Clip(c.Name, 100);
        d["role"] = c.ControlType.ProgrammaticName.Replace("ControlType.", "").ToLowerInvariant();
        d["password"] = c.IsPassword;
        d["pid"] = c.ProcessId;
        return d;
    }

    // The focused control, whether it takes text, and how much text it holds. Never the text itself.
    static object Field(AutomationElement e)
    {
        var d = (Dictionary<string, object>)Info(e);
        d["editable"] = false;
        if (e == null || (bool)d["password"]) return d;
        var type = e.Current.ControlType;
        object p;
        if (e.TryGetCurrentPattern(ValuePattern.Pattern, out p))
        {
            var v = ((ValuePattern)p).Current;
            d["editable"] = !v.IsReadOnly && (type == ControlType.Edit || type == ControlType.Document || type == ControlType.ComboBox);
            d["length"] = (v.Value ?? "").Length;
        }
        if (type == ControlType.Document && e.TryGetCurrentPattern(TextPattern.Pattern, out p))
            d["length"] = ((TextPattern)p).DocumentRange.GetText(-1).TrimEnd('\r', '\n').Length;
        return d;
    }

    static object Screenshot(int maxWidth)
    {
        var screen = System.Windows.Forms.Screen.FromHandle(Target()).Bounds;
        double scale = Math.Min(1.0, (double)maxWidth / screen.Width);
        int w = (int)Math.Round(screen.Width * scale), h = (int)Math.Round(screen.Height * scale);
        using (var full = new Bitmap(screen.Width, screen.Height, PixelFormat.Format24bppRgb))
        using (var small = new Bitmap(w, h, PixelFormat.Format24bppRgb))
        using (var ms = new MemoryStream())
        {
            using (var g = Graphics.FromImage(full)) g.CopyFromScreen(screen.Location, Point.Empty, screen.Size);
            using (var g = Graphics.FromImage(small)) { g.InterpolationMode = InterpolationMode.HighQualityBilinear; g.DrawImage(full, 0, 0, w, h); }
            var enc = ImageCodecInfo.GetImageEncoders().First(x => x.MimeType == "image/jpeg");
            var ep = new EncoderParameters(1);
            ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 75L);
            small.Save(ms, enc, ep);
            return new Dictionary<string, object> { { "data", Convert.ToBase64String(ms.ToArray()) }, { "width", w }, { "height", h },
                { "originX", screen.X }, { "originY", screen.Y }, { "screenWidth", screen.Width }, { "screenHeight", screen.Height } };
        }
    }

    // ---- acting ----

    static object Click(Args a)
    {
        Expect(a);
        var e = Find(a.Int("element", 0));
        if (!e.Current.IsEnabled) throw new HelperException("That control is disabled.");
        if (!a.Bool("double") && a.Str("button") != "right")
        {
            // Accessibility action first: no pointer, so nothing to misplace.
            object p;
            Action act = null;
            if (e.TryGetCurrentPattern(InvokePattern.Pattern, out p)) { var x = (InvokePattern)p; act = x.Invoke; }
            else if (e.TryGetCurrentPattern(TogglePattern.Pattern, out p)) { var x = (TogglePattern)p; act = x.Toggle; }
            else if (e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) { var x = (SelectionItemPattern)p; act = x.Select; }
            else if (e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p))
            {
                var x = (ExpandCollapsePattern)p;
                if (x.Current.ExpandCollapseState == ExpandCollapseState.Expanded) act = x.Collapse; else act = x.Expand;
            }
            if (act != null)
            {
                Exception err = null;
                var t = new Thread(() => { try { act(); } catch (Exception ex) { err = ex; } });
                t.IsBackground = true;
                t.Start();
                // A click that opens a modal dialog can block until it closes. It has still happened.
                if (!t.Join(1500) || err == null) return "accessibility";
                if (err is ElementNotAvailableException) throw err;
            }
        }
        var r = e.Current.BoundingRectangle;
        if (r.IsEmpty) throw new HelperException("That element is not visible.");
        System.Windows.Point pt;
        if (!e.TryGetClickablePoint(out pt)) pt = new System.Windows.Point(r.X + r.Width / 2, r.Y + r.Height / 2);
        var top = AutomationElement.FromPoint(pt);
        if (top != null && top.Current.ProcessId != e.Current.ProcessId) throw new HelperException("Another window is covering that element.");
        MouseClick((int)pt.X, (int)pt.Y, a.Str("button"), a.Bool("double"));
        return "pointer";
    }

    static void MouseClick(int x, int y, string button, bool twice)
    {
        if (!Native.SetCursorPos(x, y)) throw new HelperException("Could not move the pointer.");
        Thread.Sleep(15);
        uint down = button == "right" ? 0x8u : 0x2u, up = button == "right" ? 0x10u : 0x4u;
        for (int i = 0; i < (twice ? 2 : 1); i++) Send(new[] { M(down, 0), M(up, 0) });
    }

    static void Scroll(Args a)
    {
        var h = Target();
        Native.RECT r;
        Native.GetWindowRect(h, out r);
        Native.SetCursorPos((r.L + r.R) / 2, (r.T + r.B) / 2);
        string dir = a.Str("direction");
        int n = Math.Max(1, Math.Min(30, a.Int("amount", 5)));
        for (int i = 0; i < n; i++)
        {
            if (dir == "left" || dir == "right") Send(new[] { M(0x1000, dir == "right" ? 120 : -120) });
            else Send(new[] { M(0x800, dir == "up" ? 120 : -120) });
            Thread.Sleep(8);
        }
    }

    const string NoPasswords = "Codemef never types into password fields. Ask the user to do it.";

    static void FocusElement(AutomationElement e)
    {
        if (e.Current.IsPassword) throw new HelperException(NoPasswords);
        e.SetFocus();
        for (int i = 0; i < 25 && !e.Current.HasKeyboardFocus; i++) Thread.Sleep(20);
    }

    // Accessibility can report the previous field for a moment after focus moves, so wait for two
    // matching answers and also ask the window itself, which is always up to date.
    static void RefusePassword()
    {
        int[] last = null;
        for (int i = 0; i < 15; i++)
        {
            var info = new Native.GUITHREADINFO { size = Marshal.SizeOf(typeof(Native.GUITHREADINFO)) };
            if (Native.GetGUIThreadInfo(0, ref info) && info.focus != IntPtr.Zero)
            {
                // Standard Windows text boxes carry a password style.
                if (ClassOf(info.focus).IndexOf("Edit", StringComparison.OrdinalIgnoreCase) >= 0 && (Native.GetWindowLong(info.focus, -16) & 0x20) != 0)
                    throw new HelperException(NoPasswords);
            }
            var f = AutomationElement.FocusedElement;
            int[] id = null;
            if (f != null)
            {
                if (f.Current.IsPassword) throw new HelperException(NoPasswords);
                id = f.GetRuntimeId();
            }
            if (id != null && last != null && id.SequenceEqual(last)) return;
            last = id;
            Thread.Sleep(25);
        }
    }

    static object TypeText(Args a)
    {
        Expect(a);
        RefusePassword();
        string text = a.Str("text").Replace("\r\n", "\n");

        // Rich text boxes, such as Notepad's, take the whole text at once: exact, and with no autocorrect.
        var info = new Native.GUITHREADINFO { size = Marshal.SizeOf(typeof(Native.GUITHREADINFO)) };
        if (Native.GetGUIThreadInfo(0, ref info) && info.focus != IntPtr.Zero
            && ClassOf(info.focus).StartsWith("RichEdit", StringComparison.OrdinalIgnoreCase)
            && (Native.GetWindowLong(info.focus, -16) & 0x800) == 0) // not read-only
        {
            IntPtr done;
            if (Native.SendMessageTimeout(info.focus, 0x00C2, new IntPtr(1), text.Replace("\n", "\r\n"), 2, 3000, out done) == IntPtr.Zero)
                throw new HelperException("The app did not respond, so the text may not have arrived.");
            return true;
        }

        // Some apps read typed letters late and repeat the newest one if they come all at once.
        bool fast = a.Bool("fast");
        var list = new List<Native.INPUT>();
        if (!fast) Native.timeBeginPeriod(1);
        try
        {
        foreach (char c in text)
        {
            if (c == '\n') { list.Add(K(0x0D, 0, 0)); list.Add(K(0x0D, 0, 2)); }
            else if (c == '\t') { list.Add(K(0x09, 0, 0)); list.Add(K(0x09, 0, 2)); }
            else { list.Add(K(0, c, 4)); list.Add(K(0, c, 6)); }
            if (fast || char.IsHighSurrogate(c)) continue;
            if (a.Has("hwnd") && Native.GetForegroundWindow() != new IntPtr(a.Long("hwnd"))) Expect(a);
            Send(list.ToArray());
            list.Clear();
            Thread.Sleep(6);
        }
        }
        finally { if (!fast) Native.timeEndPeriod(1); }
        if (list.Count > 0) Send(list.ToArray());
        return true;
    }

    // Does the focused field contain this text? null when the field cannot be read.
    static object Holds(string text)
    {
        var e = AutomationElement.FocusedElement;
        if (e == null || e.Current.IsPassword) return null;
        object p;
        string value = null;
        if (e.TryGetCurrentPattern(TextPattern.Pattern, out p)) value = ((TextPattern)p).DocumentRange.GetText(-1);
        else if (e.TryGetCurrentPattern(ValuePattern.Pattern, out p)) value = ((ValuePattern)p).Current.Value;
        if (string.IsNullOrEmpty(value)) return null;
        Func<string, string> plain = s => s.Replace("\r\n", "\n").Replace('\r', '\n').Replace('\u00a0', ' ');
        return plain(value).Contains(plain(text));
    }

    static readonly Dictionary<string, ushort> Keys = new Dictionary<string, ushort> {
        {"ctrl",0x11},{"control",0x11},{"shift",0x10},{"alt",0x12},{"win",0x5B},{"windows",0x5B},{"enter",0x0D},{"return",0x0D},{"tab",0x09},
        {"esc",0x1B},{"escape",0x1B},{"space",0x20},{"backspace",0x08},{"delete",0x2E},{"del",0x2E},{"insert",0x2D},{"home",0x24},{"end",0x23},
        {"pageup",0x21},{"pagedown",0x22},{"up",0x26},{"down",0x28},{"left",0x25},{"right",0x27},{"printscreen",0x2C},
        {"volumemute",0xAD},{"volumedown",0xAE},{"volumeup",0xAF},{"nexttrack",0xB0},{"prevtrack",0xB1},{"playpause",0xB3},
        {";",0xBA},{"=",0xBB},{"plus",0xBB},{",",0xBC},{"-",0xBD},{"minus",0xBD},{".",0xBE},{"/",0xBF},{"`",0xC0},{"[",0xDB},{"\\",0xDC},{"]",0xDD},{"'",0xDE} };
    static readonly HashSet<ushort> Extended = new HashSet<ushort> { 0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x26, 0x28, 0x25, 0x27, 0x5B, 0xAD, 0xAE, 0xAF, 0xB0, 0xB1, 0xB3 };

    static void Key(string combo)
    {
        var vks = new List<ushort>();
        foreach (var raw in combo.ToLowerInvariant().Split('+'))
        {
            var k = raw.Trim();
            ushort vk;
            int fn;
            if (Keys.TryGetValue(k, out vk)) vks.Add(vk);
            else if (k.Length == 1 && ((k[0] >= 'a' && k[0] <= 'z') || (k[0] >= '0' && k[0] <= '9'))) vks.Add(char.ToUpperInvariant(k[0]));
            else if (k.Length > 1 && k[0] == 'f' && int.TryParse(k.Substring(1), out fn) && fn >= 1 && fn <= 24) vks.Add((ushort)(0x6F + fn));
            else throw new HelperException("Unknown key \"" + k + "\".");
        }
        // If the user is still holding a shortcut, its keys would mix with these. Wait for them to let go.
        for (int i = 0; i < 100 && new[] { 0x10, 0x11, 0x12, 0x5B, 0x5C }.Any(m => (Native.GetAsyncKeyState(m) & 0x8000) != 0); i++) Thread.Sleep(20);
        var list = new List<Native.INPUT>();
        foreach (var v in vks) list.Add(K(v, 0, Extended.Contains(v) ? 1u : 0u));
        for (int i = vks.Count - 1; i >= 0; i--) list.Add(K(vks[i], 0, (Extended.Contains(vks[i]) ? 1u : 0u) | 2u));
        Send(list.ToArray());
    }

    // Turns Windows voice typing on or off. Its shortcut only toggles, so check before and after.
    // After another window took the focus, the first press may only close the old panel, so press again.
    // Stops early if the given window is no longer in front, as the words would go elsewhere.
    static object Voice(bool on, IntPtr window)
    {
        for (int press = 0; press < 4; press++)
        {
            if (Recording.By("TextInputHost") == on) return on;
            if (window != IntPtr.Zero && Native.GetForegroundWindow() != window) return !on;
            Key("win+h");
            for (int i = 0; i < 24; i++)
            {
                Thread.Sleep(50);
                if (Recording.By("TextInputHost") == on) return on;
            }
        }
        return !on;
    }

    static Native.INPUT K(ushort vk, ushort scan, uint flags)
    {
        var i = new Native.INPUT { type = 1 };
        i.u.ki = new Native.KEYBDINPUT { vk = vk, scan = scan, flags = flags };
        return i;
    }

    static Native.INPUT M(uint flags, int data)
    {
        var i = new Native.INPUT { type = 0 };
        i.u.mi = new Native.MOUSEINPUT { flags = flags, data = data };
        return i;
    }

    static void Send(Native.INPUT[] list)
    {
        if (list.Length == 0) return;
        if (Native.SendInput((uint)list.Length, list, Marshal.SizeOf(typeof(Native.INPUT))) != list.Length)
            throw new HelperException("Windows blocked the input.");
    }
}
