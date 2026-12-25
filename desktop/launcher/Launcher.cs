// Bot Pencari Buyer desktop launcher (compiled by scripts/desktop-build.mjs with the C# compiler
// that ships with Windows, so no SDK is needed). It:
//  - asks for the app login on first run and keeps it in %APPDATA% (password encrypted with DPAPI),
//  - runs the database migrations, then the Next.js server and the worker with the bundled Node,
//  - shows the dashboard in a Microsoft Edge app window (Edge is part of Windows 10/11),
//  - stays in the system tray so the bot keeps working when the window is closed,
//  - keeps Windows awake and installs updates published on GitHub Releases.
// C# 5 only (the in-box compiler): no string interpolation or ?. operators.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace BotPencariBuyer
{
    static class Program
    {
        public const string AppName = "Bot Pencari Buyer";
        /** Set when the launcher should start itself again after closing (login reset). */
        public static bool Restart;

        [STAThread]
        static void Main(string[] args)
        {
            bool created;
            using (var mutex = new Mutex(true, @"Local\BotPencariBuyer.Instance", out created))
            {
                if (!created)
                {
                    // Already running: ask that copy to open its window.
                    try { EventWaitHandle.OpenExisting(@"Local\BotPencariBuyer.Show").Set(); } catch { }
                    return;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                var app = new LauncherContext();
                Application.Run(app);
            }
            // After the single-instance lock is released, so the new copy can take it.
            if (Restart) Process.Start(Application.ExecutablePath);
        }
    }

    sealed class Login
    {
        public string Username;
        public string Password;
        public string Secret;
    }

    sealed class LauncherContext : ApplicationContext
    {
        [DllImport("kernel32.dll")]
        static extern uint SetThreadExecutionState(uint flags);
        const uint ES_CONTINUOUS = 0x80000000, ES_SYSTEM_REQUIRED = 0x00000001;

        const string ReleasesManifest = "https://github.com/dev-sukashawarma/bot-pencari-buyer-releases/releases/latest/download/latest.json";

        readonly string appDir = AppDomain.CurrentDomain.BaseDirectory;
        readonly string dataDir;
        readonly string logDir;
        readonly string loginFile;
        readonly NotifyIcon tray;
        readonly SynchronizationContext ui;
        readonly List<Process> children = new List<Process>();
        Login login;
        int port;
        bool ready, quitting, hintShown;
        string pendingInstaller, pendingVersion;
        System.Threading.Timer updateTimer;

        public LauncherContext()
        {
            ui = new WindowsFormsSynchronizationContext();
            SynchronizationContext.SetSynchronizationContext(ui);
            var custom = Environment.GetEnvironmentVariable("BPB_DATA_DIR");
            dataDir = string.IsNullOrEmpty(custom)
                ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), Program.AppName)
                : Path.GetFullPath(custom);
            logDir = Path.Combine(dataDir, "logs");
            loginFile = Path.Combine(dataDir, "login.json");
            Directory.CreateDirectory(logDir);

            tray = new NotifyIcon();
            tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            tray.Text = Program.AppName + " (menyiapkan...)";
            tray.ContextMenuStrip = BuildMenu();
            tray.DoubleClick += delegate { OpenWindow(); };
            tray.Visible = true;

            // The bot works around the clock: keep Windows from sleeping while it runs (the screen may still turn off).
            SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED);

            var show = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\BotPencariBuyer.Show");
            var listener = new Thread(delegate ()
            {
                while (true) { show.WaitOne(); ui.Post(delegate { OpenWindow(); }, null); }
            });
            listener.IsBackground = true;
            listener.Start();

            ui.Post(delegate { Start(); }, null);
        }

        ContextMenuStrip BuildMenu()
        {
            var m = new ContextMenuStrip();
            m.Items.Add("Buka " + Program.AppName, null, delegate { OpenWindow(); }).Font = new Font(m.Font, FontStyle.Bold);
            m.Items.Add(new ToolStripSeparator());
            m.Items.Add("Buka folder data", null, delegate { Process.Start("explorer.exe", "\"" + dataDir + "\""); });
            m.Items.Add("Buka folder log", null, delegate { Process.Start("explorer.exe", "\"" + logDir + "\""); });
            m.Items.Add(new ToolStripSeparator());
            m.Items.Add("Cek update", null, delegate { CheckForUpdate(true); });
            m.Items.Add("Ganti password...", null, delegate { ChangePassword(); });
            m.Items.Add("Atur ulang login...", null, delegate { ResetLogin(); });
            var version = m.Items.Add("Versi " + AppVersion.Value);
            version.Enabled = false;
            m.Items.Add(new ToolStripSeparator());
            m.Items.Add("Keluar (bot berhenti)", null, delegate { Quit(); });
            return m;
        }

        // ---------- Start-up ----------

        void Start()
        {
            login = ReadLogin();
            if (login == null)
            {
                using (var form = new SetupForm(null))
                {
                    if (form.ShowDialog() != DialogResult.OK) { Quit(); return; }
                    login = SaveLogin(form.Username, form.Password);
                }
            }

            var splash = new SplashForm();
            splash.Show();
            var worker = new Thread(delegate ()
            {
                string error = null;
                try { Boot(); }
                catch (Exception e) { error = e.Message; }
                ui.Post(delegate
                {
                    splash.Close();
                    if (error != null)
                    {
                        MessageBox.Show("Gagal memulai aplikasi:\n" + error + "\n\nLog: " + logDir, Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                        Quit();
                        return;
                    }
                    ready = true;
                    tray.Text = Program.AppName + " (bot berjalan)";
                    OpenWindow();
                    updateTimer = new System.Threading.Timer(delegate { CheckForUpdate(false); }, null, 30000, 4 * 60 * 60 * 1000);
                }, null);
            });
            worker.IsBackground = true;
            worker.Start();
        }

        void Boot()
        {
            port = FreePort();
            var serverDir = Path.Combine(appDir, "server");
            var migrate = Run("migrate", Path.Combine(serverDir, "migrate.cjs"), serverDir, false);
            migrate.WaitForExit();
            if (migrate.ExitCode != 0) throw new Exception("Migrasi database gagal (kode " + migrate.ExitCode + "). Lihat logs\\migrate.log");
            Run("server", Path.Combine(serverDir, "server.js"), serverDir, true);
            Run("worker", Path.Combine(serverDir, "worker.cjs"), serverDir, true);
            WaitForServer(TimeSpan.FromMinutes(3));
        }

        static int FreePort()
        {
            var l = new TcpListener(IPAddress.Loopback, 0);
            l.Start();
            int p = ((IPEndPoint)l.LocalEndpoint).Port;
            l.Stop();
            return p;
        }

        Process Run(string name, string script, string cwd, bool watch)
        {
            var psi = new ProcessStartInfo(Path.Combine(appDir, "bpb-node.exe"), "\"" + script + "\"");
            psi.WorkingDirectory = cwd;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            var env = psi.EnvironmentVariables;
            // Keys come from Pengaturan -> Kunci API; never pick up variables from the PC.
            foreach (var k in new[] { "GOOGLE_PLACES_API_KEY", "AI_API_KEY", "AI_BASE_URL", "AI_MODEL", "AI_PROVIDER", "SENDWIA_BASE_URL", "NODE_OPTIONS" }) env.Remove(k);
            env["NODE_ENV"] = "production";
            env["NEXT_TELEMETRY_DISABLED"] = "1";
            env["DATABASE_PATH"] = Path.Combine(dataDir, "leadmap.db");
            env["UPLOADS_DIR"] = Path.Combine(dataDir, "uploads");
            env["APP_USERNAME"] = login.Username;
            env["APP_PASSWORD"] = login.Password;
            env["AUTH_SECRET"] = login.Secret;
            env["DATA_SECRET"] = DataSecret();
            env["APP_URL"] = "http://localhost:" + port;
            env["PORT"] = port.ToString();
            env["HOSTNAME"] = "127.0.0.1";

            var log = new StreamWriter(Path.Combine(logDir, name + ".log"), true, Encoding.UTF8);
            log.AutoFlush = true;
            log.WriteLine();
            log.WriteLine("===== " + DateTime.Now.ToString("s") + " start " + name + " =====");
            var p = new Process();
            p.StartInfo = psi;
            p.EnableRaisingEvents = true;
            DataReceivedEventHandler write = delegate (object s, DataReceivedEventArgs e) { if (e.Data != null) lock (log) log.WriteLine(e.Data); };
            p.OutputDataReceived += write;
            p.ErrorDataReceived += write;
            p.Exited += delegate
            {
                if (quitting || !watch) return;
                ui.Post(delegate
                {
                    if (quitting) return;
                    MessageBox.Show("Proses " + name + " berhenti (kode " + p.ExitCode + "). Aplikasi akan ditutup.\n\nLog: " + Path.Combine(logDir, name + ".log"), Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                    Quit();
                }, null);
            };
            p.Start();
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            lock (children) children.Add(p);
            return p;
        }

        void WaitForServer(TimeSpan timeout)
        {
            var until = DateTime.UtcNow + timeout;
            while (DateTime.UtcNow < until)
            {
                try
                {
                    var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
                    req.Timeout = 5000;
                    using (var res = (HttpWebResponse)req.GetResponse())
                        if (res.StatusCode == HttpStatusCode.OK) return;
                }
                catch { }
                Thread.Sleep(500);
            }
            throw new Exception("Server tidak merespons. Lihat logs\\server.log");
        }

        // ---------- Window ----------

        /** Opens the dashboard, already signed in with a one-time token (see /api/auth/desktop). */
        void OpenWindow()
        {
            if (!ready) return;
            var target = "http://localhost:" + port + "/api/auth/desktop?token=" + Uri.EscapeDataString(OneTimeToken()) + "&next=%2Fdashboard";
            var edge = FindEdge();
            if (edge == null) { Process.Start(target); return; }
            var args = string.Format(
                "--app=\"{0}\" --user-data-dir=\"{1}\" --lang=id --no-first-run --no-default-browser-check --disable-features=Translate,msEdgeTranslate,msEdgeSidebarV2,msHubApps --window-size=1360,880",
                target, Path.Combine(dataDir, "browser"));
            try
            {
                var p = Process.Start(edge, args);
                if (!hintShown && p != null)
                {
                    p.EnableRaisingEvents = true;
                    p.Exited += delegate { ui.Post(delegate { ShowTrayHint(); }, null); };
                }
            }
            catch { Process.Start(target); }
        }

        void ShowTrayHint()
        {
            if (hintShown || quitting) return;
            hintShown = true;
            tray.ShowBalloonTip(6000, Program.AppName, "Bot tetap berjalan di sini. Klik dua kali ikon ini untuk membuka lagi, atau klik kanan → Keluar.", ToolTipIcon.Info);
        }

        static string FindEdge()
        {
            foreach (var hive in new[] { Microsoft.Win32.Registry.CurrentUser, Microsoft.Win32.Registry.LocalMachine })
            {
                using (var key = hive.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe"))
                {
                    var path = key == null ? null : key.GetValue(null) as string;
                    if (!string.IsNullOrEmpty(path) && File.Exists(path)) return path;
                }
            }
            foreach (var root in new[] { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles) })
            {
                var path = Path.Combine(root, @"Microsoft\Edge\Application\msedge.exe");
                if (File.Exists(path)) return path;
            }
            return null;
        }

        /** Same format as createSessionToken in src/lib/auth/session.ts, valid for two minutes. */
        string OneTimeToken()
        {
            long expires = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds + 120000;
            var payload = B64Url(Encoding.UTF8.GetBytes(login.Username)) + "." + expires;
            using (var h = new HMACSHA256(Encoding.UTF8.GetBytes(login.Secret)))
                return payload + "." + B64Url(h.ComputeHash(Encoding.UTF8.GetBytes(payload)));
        }

        static string B64Url(byte[] b)
        {
            return Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        }

        // ---------- Login ----------

        Login ReadLogin()
        {
            try
            {
                var raw = new JavaScriptSerializer().Deserialize<Dictionary<string, string>>(File.ReadAllText(loginFile));
                var pass = Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(raw["passwordEnc"]), null, DataProtectionScope.CurrentUser));
                if (string.IsNullOrEmpty(raw["username"]) || string.IsNullOrEmpty(pass) || string.IsNullOrEmpty(raw["secret"])) return null;
                return new Login { Username = raw["username"], Password = pass, Secret = raw["secret"] };
            }
            catch { return null; }
        }

        Login SaveLogin(string username, string password)
        {
            var secretBytes = new byte[48];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(secretBytes);
            var l = new Login { Username = username, Password = password, Secret = B64Url(secretBytes) };
            var record = new Dictionary<string, string>();
            record["username"] = username;
            record["secret"] = l.Secret;
            // Windows DPAPI: only this Windows user can decrypt the password.
            record["passwordEnc"] = Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(password), null, DataProtectionScope.CurrentUser));
            record["createdAt"] = DateTime.UtcNow.ToString("o");
            Directory.CreateDirectory(dataDir);
            File.WriteAllText(loginFile, new JavaScriptSerializer().Serialize(record));
            return l;
        }

        /**
         * Seals the saved API keys and mailbox password. Unlike login.Secret it survives a new password or a
         * login reset, so nobody has to type their keys again. Starts as the login secret that sealed them so far.
         */
        string DataSecret()
        {
            var file = Path.Combine(dataDir, "data-secret.txt");
            if (File.Exists(file))
            {
                var saved = File.ReadAllText(file).Trim();
                if (saved.Length > 0) return saved;
            }
            File.WriteAllText(file, login.Secret);
            return login.Secret;
        }

        /**
         * New password (and optionally username) without asking for the old one: whoever can use this
         * Windows account already has the data. Restarts so the server and worker use the new login.
         */
        void ChangePassword()
        {
            if (login == null) return;
            using (var form = new SetupForm(login.Username))
            {
                if (form.ShowDialog() != DialogResult.OK) return;
                // A new secret too, so sessions signed with the old password stop working.
                login = SaveLogin(form.Username, form.Password);
            }
            MessageBox.Show("Password baru tersimpan. Aplikasi dibuka ulang sebentar.", Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Information);
            Program.Restart = true;
            Quit();
        }

        void ResetLogin()
        {
            var ok = MessageBox.Show("Atur ulang username dan password?\n\nData (leads, WhatsApp, pengaturan) tetap aman. Aplikasi akan dibuka ulang ke layar pembuatan login.",
                Program.AppName, MessageBoxButtons.OKCancel, MessageBoxIcon.Warning);
            if (ok != DialogResult.OK) return;
            try { File.Delete(loginFile); } catch { }
            Program.Restart = true;
            Quit();
        }

        // ---------- Updates ----------

        void CheckForUpdate(bool manual)
        {
            var t = new Thread(delegate ()
            {
                try
                {
                    if (pendingInstaller != null) { ui.Post(delegate { PromptInstall(); }, null); return; }
                    ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | (SecurityProtocolType)12288;
                    string json;
                    using (var wc = new WebClient()) { wc.Headers.Add("User-Agent", "BotPencariBuyer"); json = wc.DownloadString(ReleasesManifest); }
                    var m = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
                    var version = (string)m["version"];
                    if (!IsNewer(version, AppVersion.Value))
                    {
                        if (manual) ui.Post(delegate { MessageBox.Show("Aplikasi sudah versi terbaru (" + AppVersion.Value + ").", Program.AppName); }, null);
                        return;
                    }
                    var url = (string)m["url"];
                    var sha = ((string)m["sha256"]).ToLowerInvariant();
                    if (manual) ui.Post(delegate { tray.ShowBalloonTip(4000, Program.AppName, "Mengunduh versi " + version + "... bot tetap berjalan.", ToolTipIcon.Info); }, null);
                    var file = Path.Combine(Path.GetTempPath(), "BotPencariBuyer-Setup-" + version + ".exe");
                    using (var wc = new WebClient()) { wc.Headers.Add("User-Agent", "BotPencariBuyer"); wc.DownloadFile(url, file); }
                    string actual;
                    using (var s = File.OpenRead(file)) using (var h = SHA256.Create()) actual = BitConverter.ToString(h.ComputeHash(s)).Replace("-", "").ToLowerInvariant();
                    if (actual != sha) { File.Delete(file); throw new Exception("File update rusak (checksum tidak cocok)."); }
                    pendingInstaller = file;
                    pendingVersion = version;
                    ui.Post(delegate { PromptInstall(); }, null);
                }
                catch (Exception e)
                {
                    try { File.AppendAllText(Path.Combine(logDir, "updater.log"), DateTime.Now.ToString("s") + " " + e.Message + Environment.NewLine); } catch { }
                    if (manual) ui.Post(delegate { MessageBox.Show("Gagal mengecek update. Periksa koneksi internet, lalu coba lagi.\n\n" + e.Message, Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning); }, null);
                }
            });
            t.IsBackground = true;
            t.Start();
        }

        void PromptInstall()
        {
            if (pendingInstaller == null || quitting) return;
            var auto = Environment.GetEnvironmentVariable("BPB_UPDATE_AUTOINSTALL") == "1";
            if (!auto)
            {
                var answer = MessageBox.Show("Versi baru " + pendingVersion + " siap dipasang.\n\nAplikasi akan tertutup dan terbuka lagi sendiri dalam beberapa detik. Data dan login tidak berubah.\n\nPasang sekarang?",
                    Program.AppName, MessageBoxButtons.YesNo, MessageBoxIcon.Information);
                if (answer != DialogResult.Yes) return;
            }
            var installer = pendingInstaller;
            Quit();
            // /S = silent; the installer starts the new version when it is done.
            Process.Start(installer, "/S /UPDATE");
        }

        static bool IsNewer(string candidate, string current)
        {
            Version a, b;
            return Version.TryParse(Regex.Replace(candidate, "[^0-9.]", ""), out a) && Version.TryParse(Regex.Replace(current, "[^0-9.]", ""), out b) && a > b;
        }

        // ---------- Shutdown ----------

        void Quit()
        {
            if (quitting) return;
            quitting = true;
            if (updateTimer != null) updateTimer.Dispose();
            lock (children)
            {
                foreach (var p in children)
                {
                    try { if (!p.HasExited) { p.Kill(); p.WaitForExit(5000); } } catch { }
                }
            }
            tray.Visible = false;
            tray.Dispose();
            SetThreadExecutionState(ES_CONTINUOUS);
            ExitThread();
        }
    }

    /** First run ("Buat Login") or the tray's "Ganti password": username and a new password. */
    sealed class SetupForm : Form
    {
        readonly TextBox user = new TextBox(), pass = new TextBox(), confirm = new TextBox();
        readonly Label error = new Label();
        readonly float scale;
        public string Username { get { return user.Text.Trim(); } }
        public string Password { get { return pass.Text; } }

        int S(int v) { return (int)Math.Round(v * scale); }

        /** currentUsername == null: first run. Otherwise: change the password of this login (no old password asked). */
        public SetupForm(string currentUsername)
        {
            bool change = currentUsername != null;
            AutoScaleMode = AutoScaleMode.None;
            using (var g = CreateGraphics()) scale = g.DpiX / 96f;
            Text = Program.AppName + (change ? " — Ganti Password" : " — Buat Login");
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(21, 20, 17);
            ForeColor = Color.FromArgb(243, 239, 230);
            Font = new Font("Segoe UI", 10f);

            int left = S(28), width = S(364);
            var gold = Color.FromArgb(211, 176, 108);
            int y = S(22);
            y = Add(new Label { Text = change ? "Ganti password" : "Selamat datang", Font = new Font("Segoe UI Semibold", 15f) }, y, S(6));
            y = Add(new Label
            {
                Text = change
                    ? "Buat password baru untuk login ini, tanpa perlu password lama. Data (leads, WhatsApp, pengaturan) tetap aman; aplikasi dibuka ulang sebentar."
                    : "Buat username dan password untuk masuk ke Bot Pencari Buyer. Simpan baik-baik, ini dipakai setiap kali login.",
                ForeColor = Color.FromArgb(163, 157, 144),
            }, y, S(18));
            user.Text = currentUsername ?? "";
            y = AddField("Username", user, y);
            pass.UseSystemPasswordChar = true;
            y = AddField(change ? "Password baru (minimal 8 karakter)" : "Password (minimal 8 karakter)", pass, y);
            confirm.UseSystemPasswordChar = true;
            y = AddField("Ulangi password", confirm, y);
            error.ForeColor = Color.FromArgb(255, 123, 123);
            error.Location = new Point(left, y);
            error.Size = new Size(width, S(38));
            Controls.Add(error);
            y += S(42);
            var ok = new Button { Text = change ? "Simpan password baru" : "Buat login && mulai", BackColor = gold, ForeColor = Color.FromArgb(26, 20, 8), FlatStyle = FlatStyle.Flat, Font = new Font("Segoe UI Semibold", 10.5f) };
            ok.FlatAppearance.BorderSize = 0;
            ok.Location = new Point(left, y);
            ok.Size = new Size(width, S(42));
            ok.Click += delegate { Submit(); };
            Controls.Add(ok);
            AcceptButton = ok;
            ClientSize = new Size(left * 2 + width, y + S(42) + S(26));
            Shown += delegate { (change ? pass : user).Focus(); };
        }

        /** Adds a wrapping label at y and returns the y below it (its real, measured height). */
        int Add(Label label, int y, int gap)
        {
            label.AutoSize = true;
            label.MaximumSize = new Size(S(364), 0);
            label.Location = new Point(S(28), y);
            Controls.Add(label);
            return y + label.PreferredHeight + gap;
        }

        int AddField(string text, TextBox box, int y)
        {
            y = Add(new Label { Text = text, ForeColor = Color.FromArgb(200, 194, 182) }, y, S(4));
            box.Location = new Point(S(28), y);
            box.Width = S(364);
            box.BackColor = Color.FromArgb(13, 12, 10);
            box.ForeColor = Color.FromArgb(243, 239, 230);
            box.BorderStyle = BorderStyle.FixedSingle;
            Controls.Add(box);
            return y + box.PreferredHeight + S(14);
        }

        void Submit()
        {
            if (!Regex.IsMatch(Username, "^[A-Za-z0-9._-]{3,32}$")) { error.Text = "Username 3–32 karakter: huruf, angka, titik, minus, garis bawah"; return; }
            if (Password.Length < 8) { error.Text = "Password minimal 8 karakter"; return; }
            if (Password != confirm.Text) { error.Text = "Konfirmasi password tidak sama"; return; }
            DialogResult = DialogResult.OK;
            Close();
        }
    }

    /** "Menyiapkan..." while the database and the bot start. */
    sealed class SplashForm : Form
    {
        public SplashForm()
        {
            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ShowInTaskbar = true;
            Text = Program.AppName;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            BackColor = Color.FromArgb(21, 20, 17);
            ClientSize = new Size(360, 150);
            Controls.Add(new Label { Text = Program.AppName, Font = new Font("Segoe UI Semibold", 14f), ForeColor = Color.FromArgb(242, 219, 163), AutoSize = false, TextAlign = ContentAlignment.MiddleCenter, Size = new Size(360, 40), Location = new Point(0, 38) });
            Controls.Add(new Label { Text = "Menyiapkan database dan menyalakan bot…", Font = new Font("Segoe UI", 10f), ForeColor = Color.FromArgb(163, 157, 144), AutoSize = false, TextAlign = ContentAlignment.MiddleCenter, Size = new Size(360, 30), Location = new Point(0, 80) });
        }
    }
}
