using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;

namespace Eclipse {
    public static class Desktop {
        public const string Family = "OpenAI.Codex_2p2nqsd0c76g0";
        public const string AppId = Family + "!App";
        [StructLayout(LayoutKind.Sequential)] public struct Bounds {
            public int Left, Top, Right, Bottom;
            public int Width { get { return Right - Left; } }
            public int Height { get { return Bottom - Top; } }
        }
        [StructLayout(LayoutKind.Sequential)] struct MonitorInfo { public int Size; public Bounds Monitor, Work; public uint Flags; }
        [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
        delegate bool EnumProc(IntPtr window, IntPtr param);
        [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr param);
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Bounds rect);
        [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
        [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point point, uint flags);
        [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
        [DllImport("user32.dll", CharSet=CharSet.Auto)] static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
        [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
        [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr window);
        [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr window);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
        [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int command);
        [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int length);
        [DllImport("user32.dll",EntryPoint="GetWindowLongW")] static extern int GetWindowLong(IntPtr window, int index);
        [DllImport("user32.dll",EntryPoint="SetWindowLongW")] static extern int SetWindowLong(IntPtr window, int index, int value);
        [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr window, uint key, byte alpha, uint flags);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
        [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern int GetPackageFamilyName(IntPtr process, ref uint length, StringBuilder name);

        public static void PhysicalPixels() {
            try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }
        }
        public static Bounds Screen(IntPtr target) {
            Point cursor;
            GetCursorPos(out cursor);
            IntPtr monitor = target == IntPtr.Zero || IsIconic(target) ?
                MonitorFromPoint(cursor, 2) : MonitorFromWindow(target, 2);
            MonitorInfo info = new MonitorInfo();
            info.Size = Marshal.SizeOf(typeof(MonitorInfo));
            if (!GetMonitorInfo(monitor, ref info)) throw new InvalidOperationException("No display found");
            return info.Monitor;
        }
        public static int Owner(IntPtr window) {
            int id = 0;
            if (window != IntPtr.Zero) GetWindowThreadProcessId(window, out id);
            return id;
        }
        static string ClassOf(IntPtr window) {
            StringBuilder name = new StringBuilder(128);
            GetClassName(window, name, name.Capacity);
            return name.ToString();
        }
        public static bool IsShell(IntPtr window) {
            string name = ClassOf(window);
            return name=="Progman" || name=="WorkerW" || name=="Shell_TrayWnd" || name=="Shell_SecondaryTrayWnd";
        }
        static bool IsCodex(int id) {
            try {
                using (Process p = Process.GetProcessById(id)) {
                    if (!String.Equals(p.ProcessName,"ChatGPT",StringComparison.OrdinalIgnoreCase) &&
                        !String.Equals(p.ProcessName,"Codex",StringComparison.OrdinalIgnoreCase)) return false;
                    StringBuilder name = new StringBuilder(256);
                    uint n = (uint)name.Capacity;
                    if (GetPackageFamilyName(p.Handle,ref n,name)==0 && name.ToString()==Family) return true;
                    // Some Windows configurations expose the executable path only.
                    string file = p.MainModule.FileName;
                    return file.IndexOf(@"\WindowsApps\OpenAI.Codex_", StringComparison.OrdinalIgnoreCase)>=0 &&
                        file.IndexOf(@"__2p2nqsd0c76g0\app\",StringComparison.OrdinalIgnoreCase)>=0;
                }
            } catch { return false; } // A startup process may already have exited.
        }
        // Enumerate real top-level application windows. A successful activation
        // can refer to a short-lived forwarder rather than the visible instance.
        public static IntPtr FindTarget(IntPtr previous) {
            IntPtr best=IntPtr.Zero, active=GetForegroundWindow();
            long bestScore=-1;
            EnumWindows(delegate(IntPtr h, IntPtr unused) {
                if (!IsWindowVisible(h) || (GetWindowLong(h,-20)&0x80)!=0) return true;
                if (ClassOf(h)!="Chrome_WidgetWin_1") return true;
                Bounds rect;
                int cloaked;
                bool minimized=IsIconic(h);
                if (!GetWindowRect(h,out rect) || (!minimized && (rect.Width<300 || rect.Height<200))) return true;
                if (DwmGetWindowAttribute(h,14,out cloaked,4)==0 && cloaked!=0) return true;
                if (!IsCodex(Owner(h))) return true;
                long score = (minimized ? 0L : 1L<<48) + (h==active ? 1L<<46 : 0) +
                    (h==previous ? 1L<<44 : 0) + (long)rect.Width*rect.Height;
                if (score>bestScore) { best=h; bestScore=score; }
                return true;
            }, IntPtr.Zero);
            return best;
        }
        public static void Maximize(IntPtr h) {
            if (h!=IntPtr.Zero && IsWindow(h) && IsCodex(Owner(h))) ShowWindowAsync(h,3);
        }
        public static void Cover(IntPtr h, Bounds screen) {
            SetWindowPos(h,new IntPtr(-1),screen.Left,screen.Top,screen.Width,screen.Height,0x50);
        }
        public static void Topmost(IntPtr h, bool enabled) {
            SetWindowPos(h,new IntPtr(enabled ? -1 : -2),0,0,0,0,0x213);
        }
        public static void Focus(IntPtr h) {
            if (h==IntPtr.Zero || !IsWindow(h) || h==GetForegroundWindow()) return;
            IntPtr active=GetForegroundWindow();
            if (SetForegroundWindow(h) || active==IntPtr.Zero || IsHungAppWindow(active)) return;
            // The launcher starts hidden through WScript. A new WPF thread
            // may not inherit the foreground permission of the shortcut.
            int pid;
            uint targetThread=GetWindowThreadProcessId(active,out pid), current=GetCurrentThreadId();
            if (targetThread==0 || current==targetThread || !AttachThreadInput(current,targetThread,true)) return;
            try { if (GetForegroundWindow()==active) SetForegroundWindow(h); }
            finally { AttachThreadInput(current,targetThread,false); }
        }
        // Edge uses Win32 alpha. The native window animates its own opacity.
        public static bool Alpha(IntPtr h, byte value) {
            int ex=GetWindowLong(h,-20);
            if ((ex&0x80000)==0) SetWindowLong(h,-20,ex|0x80000);
            return SetLayeredWindowAttributes(h,0,value,2);
        }
        public static void PlaceBehind(IntPtr app, IntPtr film) {
            if (IsWindow(film) && IsWindow(app) && IsCodex(Owner(app)))
                SetWindowPos(app,IntPtr.Zero,0,0,0,0,0x213); // top of non-topmost band, no activation
        }
    }

    [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IApplicationActivationManager {
        [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string appId,
            [MarshalAs(UnmanagedType.LPWStr)] string arguments, uint options, out uint pid);
    }
    public sealed class Activation {
        public volatile string Result;
        public static Activation Start() {
            Activation job = new Activation();
            Thread thread = new Thread(job.Open);
            thread.SetApartmentState(ApartmentState.STA);
            thread.IsBackground=true;
            thread.Start();
            return job;
        }
        void Open() {
            object manager=null;
            try {
                Type cls=Type.GetTypeFromCLSID(new Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C"));
                manager=Activator.CreateInstance(cls);
                uint pid;
                int hr=((IApplicationActivationManager)manager).ActivateApplication(Desktop.AppId,null,0,out pid);
                Result=String.Format("hr=0x{0:X8} pid={1}",hr,pid);
            } catch (Exception e) {
                Result="error="+e.GetType().Name+" "+e.Message;
            } finally {
                if (manager!=null) Marshal.ReleaseComObject(manager);
            }
        }
    }
}

namespace Eclipse {
    // A separate STA keeps composition and input responsive while Windows
    // resolves the Store package or the previous process finishes exiting.
    public sealed class Film {
        readonly Desktop.Bounds screen;
        readonly IntPtr initialForeground;
        readonly string moviePath, tailPath;
        readonly bool standard;
        readonly Thread thread;
        Window window;
        MediaElement movie, tail;
        DispatcherTimer timer;
        volatile Dispatcher dispatcher;
        volatile bool stopping;
        bool finished, tailOpened, tailFailed, tailStarted;
        public volatile IntPtr Handle;
        public volatile string State="Starting";
        public volatile string Error;
        public volatile string Info;
        public volatile int PositionMs;
        public volatile bool TailPlaying;

        public Film(Desktop.Bounds bounds, string path, string coda, bool isStandard) {
            screen=bounds;
            initialForeground=Desktop.GetForegroundWindow();
            moviePath=path;
            tailPath=coda;
            standard=isStandard;
            thread=new Thread(Run);
            thread.SetApartmentState(ApartmentState.STA);
            thread.IsBackground=true;
        }
        public void Start() { thread.Start(); }
        public void Fade() {
            Dispatcher d=dispatcher;
            if (d==null || d.HasShutdownStarted) return;
            d.BeginInvoke(new Action(delegate {
                if (stopping || window==null || !window.IsVisible) return;
                var fade=new System.Windows.Media.Animation.DoubleAnimation(1,0,
                    new Duration(TimeSpan.FromMilliseconds(850)));
                fade.EasingFunction=new System.Windows.Media.Animation.QuadraticEase {
                    EasingMode=System.Windows.Media.Animation.EasingMode.EaseInOut };
                window.BeginAnimation(UIElement.OpacityProperty,fade);
            }));
        }
        public void Stop() {
            stopping=true;
            Dispatcher d=dispatcher;
            if (d!=null && !d.HasShutdownStarted) {
                try { d.BeginInvoke(new Action(Close)); } catch (InvalidOperationException) { }
            }
            thread.Join(1200);
        }
        void Close() {
            if (window!=null && window.IsVisible) window.Close();
        }
        static MediaElement Player() {
            return new MediaElement { LoadedBehavior=MediaState.Manual, UnloadedBehavior=MediaState.Manual,
                Stretch=Stretch.UniformToFill, ScrubbingEnabled=true, Focusable=false };
        }
        void Fail(string message) {
            if (finished || stopping) return;
            Error=message;
            State="Failed";
        }
        void Run() {
            try {
                Desktop.PhysicalPixels();
                dispatcher=Dispatcher.CurrentDispatcher;
                if (stopping) return;
                window=new Window {
                    Title="Codex Eclipse", WindowStyle=WindowStyle.None, AllowsTransparency=true, ResizeMode=ResizeMode.NoResize,
                    WindowStartupLocation=WindowStartupLocation.Manual, Width=screen.Width, Height=screen.Height,
                    Left=screen.Left, Top=screen.Top, ShowInTaskbar=false, Topmost=true,
                    Background=new SolidColorBrush(Color.FromRgb(2,7,22)), Cursor=Cursors.None
                };
                Grid stage=new Grid { ClipToBounds=true };
                window.Content=stage;
                movie=Player();
                movie.Volume=0.73;
                stage.Children.Add(movie);
                movie.MediaFailed+=delegate(object sender, ExceptionRoutedEventArgs e) { Fail(e.ErrorException.Message); };
                movie.MediaOpened+=delegate {
                    if (!movie.HasVideo || !movie.HasAudio || movie.NaturalVideoHeight!=1080) {
                        Fail("Unexpected video or audio format"); return;
                    }
                    Info=movie.NaturalVideoWidth+"x"+movie.NaturalVideoHeight+" audio="+movie.HasAudio;
                    if (File.Exists(tailPath)) PrepareTail(stage);
                };
                movie.MediaEnded+=delegate { Finish(); };
                window.PreviewKeyDown+=delegate(object sender, KeyEventArgs e) {
                    if (e.IsRepeat || Keyboard.Modifiers!=ModifierKeys.None) return;
                    if (e.Key==Key.Escape) { Finish(); e.Handled=true; }
                    if (e.Key==Key.M) { movie.IsMuted=!movie.IsMuted; e.Handled=true; }
                };
                window.SourceInitialized+=delegate {
                    IntPtr hwnd=new WindowInteropHelper(window).Handle;
                    Desktop.Cover(hwnd,screen);
                };
                window.Loaded+=delegate {
                    if (stopping) { Close(); return; }
                    IntPtr hwnd=new WindowInteropHelper(window).Handle;
                    Desktop.Cover(hwnd,screen);
                    IntPtr active=Desktop.GetForegroundWindow();
                    if (active==initialForeground || Desktop.IsShell(active) || active==IntPtr.Zero) {
                        window.Activate();
                        Desktop.Focus(hwnd);
                    }
                    Handle=hwnd;
                    movie.Source=new Uri(moviePath);
                    movie.Play();
                };
                timer=new DispatcherTimer { Interval=TimeSpan.FromMilliseconds(50) };
                timer.Tick+=delegate {
                    if (stopping) { Close(); return; }
                    if (!finished && Info!=null && Error==null) {
                        PositionMs=(int)movie.Position.TotalMilliseconds;
                        if (PositionMs>0) State="Playing";
                    }
                    if (finished && tailStarted && !tailFailed && !TailPlaying && tail.Position.TotalMilliseconds>0) {
                        tail.Opacity=1;
                        TailPlaying=true;
                    }
                };
                timer.Start();
                if (!stopping) window.ShowDialog();
            } catch (Exception ex) { Fail(ex.Message); }
            finally {
                if (timer!=null) timer.Stop();
                if (!stopping && Error==null) State="Closed";
                try {
                    if (movie!=null) movie.Close();
                    if (tail!=null) tail.Close();
                    Close();
                } catch { }
                Handle=IntPtr.Zero;
                if (dispatcher!=null) dispatcher.InvokeShutdown();
            }
        }
        void PrepareTail(Grid stage) {
            try {
                tail=Player();
                tail.IsMuted=true;
                tail.Opacity=0;
                if (standard) {
                    double scale=Math.Max(screen.Width/1920.0,screen.Height/1080.0) /
                        Math.Max(screen.Width/2160.0,screen.Height/1080.0);
                    tail.RenderTransformOrigin=new System.Windows.Point(0.5,0.5);
                    tail.RenderTransform=new ScaleTransform(scale,scale);
                }
                stage.Children.Add(tail);
                tail.MediaFailed+=delegate { tailFailed=true; tail.Opacity=0; };
                tail.MediaOpened+=delegate { tailOpened=true; if (finished) StartTail(); };
                tail.MediaEnded+=delegate { tail.Position=TimeSpan.Zero; tail.Play(); };
                tail.Source=new Uri(tailPath);
                tail.Pause();
            } catch { tailFailed=true; }
        }
        void StartTail() {
            if (tailOpened && !tailStarted && !tailFailed) {
                tailStarted=true;
                tail.Play();
            }
        }
        void Finish() {
            if (finished) return;
            finished=true;
            movie.Pause();
            // The Windows decoder rounds NaturalDuration down to 17s on
            // some machines. Only the actual end event or Esc ends the film.
            if (PositionMs<17000 && movie.HasVideo) movie.Position=TimeSpan.FromMilliseconds(17550);
            StartTail();
            State="Finished";
        }
    }
}
