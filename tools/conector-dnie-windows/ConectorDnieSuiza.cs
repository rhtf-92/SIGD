using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("Conector DNIe — IESTP Suiza")]
[assembly: AssemblyDescription("Servicio local de lectura y firma digital con DNI electrónico para el SIGD del IESTP Suiza")]
[assembly: AssemblyCompany("Instituto de Educación Superior Tecnológico Público Suiza — Pucallpa")]
[assembly: AssemblyProduct("SIGD IESTP Suiza — Conector DNIe")]
[assembly: AssemblyCopyright("Copyright © 2026 IESTP Suiza - Pucallpa")]
[assembly: AssemblyVersion("2.0.0.0")]
[assembly: AssemblyFileVersion("2.0.0.0")]

namespace SigdConectorDnie
{
    public static class Program
    {
        private const string MutexName = @"Local\SIGD_Conector_DNIe_Suiza_4789";

        [STAThread]
        private static void Main()
        {
            bool createdNew;
            using (var mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    MessageBox.Show(
                        "El Conector DNIe SIGD ya se encuentra abierto en segundo plano (127.0.0.1:4789). Búsquelo en la barra de tareas o en los íconos ocultos del reloj.",
                        "SIGD IESTP Suiza — Conector DNIe",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information
                    );
                    return;
                }

                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
                Application.ThreadException += delegate(object s, ThreadExceptionEventArgs e)
                {
                    ConectorLog.Write("ui_thread_ex=" + e.Exception);
                };
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var mainForm = new ConectorMainForm())
                {
                    Application.Run(mainForm);
                }
            }
            Environment.Exit(0);
        }
    }

    internal static class ConectorLog
    {
        private static readonly object LogLock = new object();

        public static void Write(string msg)
        {
            try
            {
                string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SIGD");
                Directory.CreateDirectory(dir);
                string logPath = Path.Combine(dir, "conector.log");
                string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " " + msg + Environment.NewLine;
                lock (LogLock)
                {
                    File.AppendAllText(logPath, line, new UTF8Encoding(false));
                }
            }
            catch { }
        }
    }

    internal sealed class ConectorMainForm : Form
    {
        private static ConectorMainForm _instance;
        private readonly NotifyIcon _trayIcon;
        private readonly BridgeHttpServer _server;
        private readonly Label _lblEstadoServicio;
        private readonly Label _lblEstadoLector;
        private readonly Button _btnVerificar;
        private readonly Icon _appIcon;
        private readonly Image _logoImg;

        public ConectorMainForm()
        {
            _instance = this;
            _appIcon = CargarIconoAplicacion();
            _logoImg = CargarLogoEmbebido();

            Text = "Conector DNIe — IESTP \"Suiza\"";
            FormBorderStyle = FormBorderStyle.FixedSingle;
            StartPosition = FormStartPosition.CenterScreen;
            MaximizeBox = false;
            MinimizeBox = true;
            ShowInTaskbar = true;
            ClientSize = new Size(430, 260);
            BackColor = Color.White;
            Font = new Font("Segoe UI", 9F);
            if (_appIcon != null)
            {
                Icon = _appIcon;
            }

            if (_logoImg != null)
            {
                var picLogo = new PictureBox
                {
                    Image = _logoImg,
                    SizeMode = PictureBoxSizeMode.Zoom,
                    Location = new Point(22, 18),
                    Size = new Size(44, 44),
                    BackColor = Color.Transparent
                };
                Controls.Add(picLogo);
            }

            int titleLeft = _logoImg != null ? 78 : 22;
            var lblTitulo = new Label
            {
                Text = "Conector DNIe — IESTP \"Suiza\"",
                Font = new Font("Segoe UI", 11F, FontStyle.Bold),
                ForeColor = Color.FromArgb(17, 17, 17),
                Location = new Point(titleLeft, 20),
                Size = new Size(ClientSize.Width - titleLeft - 20, 22)
            };
            Controls.Add(lblTitulo);

            var lblSub = new Label
            {
                Text = "Servicio local de firma digital (127.0.0.1:4789)",
                Font = new Font("Segoe UI", 8.5F),
                ForeColor = Color.FromArgb(82, 82, 82),
                Location = new Point(titleLeft, 44),
                Size = new Size(ClientSize.Width - titleLeft - 20, 18)
            };
            Controls.Add(lblSub);

            var cardPanel = new Panel
            {
                Location = new Point(22, 78),
                Size = new Size(ClientSize.Width - 44, 76),
                BackColor = Color.FromArgb(250, 250, 250),
                BorderStyle = BorderStyle.FixedSingle
            };

            _lblEstadoServicio = new Label
            {
                Text = "Servicio local: Activo en 127.0.0.1:4789",
                Font = new Font("Segoe UI", 9F, FontStyle.Bold),
                ForeColor = Color.FromArgb(17, 17, 17),
                Location = new Point(12, 12),
                Size = new Size(cardPanel.Width - 24, 20)
            };
            cardPanel.Controls.Add(_lblEstadoServicio);

            _lblEstadoLector = new Label
            {
                Text = "Lector USB: Verificando dispositivo...",
                Font = new Font("Segoe UI", 8.5F),
                ForeColor = Color.FromArgb(82, 82, 82),
                Location = new Point(12, 36),
                Size = new Size(cardPanel.Width - 24, 30)
            };
            cardPanel.Controls.Add(_lblEstadoLector);
            Controls.Add(cardPanel);

            var lblNota = new Label
            {
                Text = "Mantenga esta ventana abierta o minimizada mientras firma en SIGD. Al cerrarla, el servicio se detiene por completo.",
                Font = new Font("Segoe UI", 8.2F),
                ForeColor = Color.FromArgb(82, 82, 82),
                Location = new Point(22, 166),
                Size = new Size(ClientSize.Width - 44, 34)
            };
            Controls.Add(lblNota);

            _btnVerificar = new Button
            {
                Text = "Verificar lector",
                Location = new Point(164, 212),
                Size = new Size(118, 32),
                BackColor = Color.White,
                ForeColor = Color.FromArgb(17, 17, 17),
                FlatStyle = FlatStyle.Flat,
                Cursor = Cursors.Hand
            };
            _btnVerificar.FlatAppearance.BorderColor = Color.FromArgb(212, 212, 216);
            _btnVerificar.Click += delegate { ActualizarEstadoLectorAsync(true); };
            Controls.Add(_btnVerificar);

            var btnCerrar = new Button
            {
                Text = "Detener y cerrar",
                Location = new Point(290, 212),
                Size = new Size(118, 32),
                BackColor = Color.FromArgb(24, 24, 27),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Cursor = Cursors.Hand
            };
            btnCerrar.FlatAppearance.BorderSize = 0;
            btnCerrar.Click += delegate { Close(); };
            Controls.Add(btnCerrar);

            _server = new BridgeHttpServer(4789);
            _server.Start();
            ConectorLog.Write(
                "bridge_started port=4789 pid=" + Process.GetCurrentProcess().Id +
                " desktop=" + SigdNative.GetCurrentDesktopName()
            );

            var menu = new ContextMenuStrip();
            var statusItem = new ToolStripMenuItem("Conector DNIe SIGD — Activo (127.0.0.1:4789)");
            statusItem.Enabled = false;
            menu.Items.Add(statusItem);
            menu.Items.Add(new ToolStripSeparator());

            var mostrarItem = new ToolStripMenuItem("Mostrar ventana");
            mostrarItem.Click += delegate { RestaurarVentana(); };
            menu.Items.Add(mostrarItem);

            var probeItem = new ToolStripMenuItem("Verificar lector DNIe");
            probeItem.Click += delegate { ActualizarEstadoLectorAsync(true); };
            menu.Items.Add(probeItem);

            menu.Items.Add(new ToolStripSeparator());

            var exitItem = new ToolStripMenuItem("Detener y salir");
            exitItem.Click += delegate { Close(); };
            menu.Items.Add(exitItem);

            _trayIcon = new NotifyIcon
            {
                Icon = _appIcon ?? SystemIcons.Application,
                Text = "SIGD IESTP Suiza — Conector DNIe (127.0.0.1:4789)",
                ContextMenuStrip = menu,
                Visible = true
            };
            _trayIcon.DoubleClick += delegate { RestaurarVentana(); };

            Shown += delegate
            {
                ActualizarEstadoLectorAsync(false);
            };
        }

        public static Icon CargarIconoAplicacion()
        {
            try
            {
                return Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
                return null;
            }
        }

        private static Image CargarLogoEmbebido()
        {
            try
            {
                using (Stream st = Assembly.GetExecutingAssembly().GetManifestResourceStream("SigdConectorDnie.logo-suiza.png"))
                {
                    if (st == null) return null;
                    using (var tmp = Image.FromStream(st))
                    {
                        return new Bitmap(tmp);
                    }
                }
            }
            catch
            {
                return null;
            }
        }

        private void RestaurarVentana()
        {
            if (IsDisposed) return;
            Show();
            if (WindowState == FormWindowState.Minimized)
            {
                WindowState = FormWindowState.Normal;
            }
            BringToFront();
            Activate();
        }

        private void ActualizarEstadoLectorAsync(bool forzarRelectura)
        {
            if (IsDisposed) return;
            try
            {
                _btnVerificar.Enabled = false;
                _lblEstadoLector.Text = "Lector USB: Consultando dispositivo...";
            }
            catch { }

            ThreadPool.QueueUserWorkItem(delegate
            {
                string textoEstado = "Lector USB: No se detectó lector conectado.";
                try
                {
                    var sw = Stopwatch.StartNew();
                    EstadoLectorPayload st = PcScBridgeService.ObtenerEstadoCacheado(forzarRelectura);
                    ConectorLog.Write("estado_lector=" + st.estado + " ms=" + sw.ElapsedMilliseconds);
                    if (st.estado == "CERTIFICADO_VALIDO" && st.certificados != null && st.certificados.Count > 0)
                    {
                        CertificadoBridgeDto cert0 = st.certificados[0];
                        string nombre = string.IsNullOrEmpty(cert0.nombreCompleto)
                            ? "Titular válido"
                            : cert0.nombreCompleto;
                        string dniPart = string.IsNullOrEmpty(cert0.dni)
                            ? ""
                            : " (DNI " + cert0.dni + ")";
                        textoEstado = "DNIe listo: " + nombre + dniPart;
                    }
                    else if (st.estado == "LECTOR_PRESENTE_SIN_TARJETA")
                    {
                        textoEstado = "Lector USB conectado — inserte su DNIe.";
                    }
                    else if (!string.IsNullOrEmpty(st.mensaje))
                    {
                        textoEstado = "Lector USB: " + st.mensaje;
                    }
                }
                catch (Exception ex)
                {
                    textoEstado = "Error al consultar lector: " + ex.Message;
                }

                try
                {
                    if (!IsDisposed && IsHandleCreated)
                    {
                        BeginInvoke((MethodInvoker)delegate
                        {
                            if (!IsDisposed)
                            {
                                _lblEstadoLector.Text = textoEstado;
                                _btnVerificar.Enabled = true;
                            }
                        });
                    }
                }
                catch { }
            });
        }

        public static T InvokeOnUiThread<T>(Func<T> fn)
        {
            ConectorMainForm host = _instance;
            if (host != null && !host.IsDisposed && host.IsHandleCreated && host.InvokeRequired)
            {
                return (T)host.Invoke(fn);
            }
            return fn();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            ConectorLog.Write("bridge_stopping reason=" + e.CloseReason);
            try { _server.Stop(); } catch { }
            if (_trayIcon != null)
            {
                _trayIcon.Visible = false;
            }
            base.OnFormClosing(e);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try { _server.Stop(); } catch { }
                if (_trayIcon != null)
                {
                    _trayIcon.Visible = false;
                    _trayIcon.Dispose();
                }
                if (_logoImg != null)
                {
                    _logoImg.Dispose();
                }
                if (_appIcon != null)
                {
                    _appIcon.Dispose();
                }
            }
            base.Dispose(disposing);
        }
    }

    internal sealed class BridgeHttpServer
    {
        private static readonly string[] OrigenesPermitidosBase = new[]
        {
            "https://sigd-suiza.duckdns.org",
            "http://localhost:5174",
            "http://localhost:5173",
            "http://127.0.0.1:5174",
            "http://127.0.0.1:5173"
        };

        private readonly int _port;
        private readonly HashSet<string> _allowedOrigins;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        private TcpListener _listener;
        private volatile bool _running;
        private Thread _acceptThread;
        private int _signingInProgress;

        public BridgeHttpServer(int port)
        {
            _port = port;
            _allowedOrigins = new HashSet<string>(OrigenesPermitidosBase, StringComparer.OrdinalIgnoreCase);
            string extras = Environment.GetEnvironmentVariable("DNIE_BRIDGE_ALLOWED_ORIGINS") ?? "";
            foreach (string raw in extras.Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries))
            {
                string trimmed = raw.Trim();
                if (!string.IsNullOrEmpty(trimmed)) _allowedOrigins.Add(trimmed);
            }
        }

        public void Start()
        {
            _listener = new TcpListener(IPAddress.Loopback, _port);
            _listener.Start();
            _running = true;
            _acceptThread = new Thread(AcceptLoop)
            {
                IsBackground = true,
                Name = "SigdBridgeHttpAccept"
            };
            _acceptThread.Start();
        }

        public void Stop()
        {
            _running = false;
            try
            {
                if (_listener != null) _listener.Stop();
            }
            catch { }
        }

        private void AcceptLoop()
        {
            while (_running)
            {
                try
                {
                    TcpClient client = _listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(HandleClient, client);
                }
                catch (SocketException)
                {
                    if (!_running) break;
                }
                catch
                {
                    if (!_running) break;
                }
            }
        }

        private void HandleClient(object state)
        {
            try
            {
                using (var client = (TcpClient)state)
                {
                    client.ReceiveTimeout = 15000;
                    client.SendTimeout = 30000;
                    using (NetworkStream stream = client.GetStream())
                    {
                        string allowedOriginForError = null;
                        try
                        {
                            HttpRequestData req = ReadHttpRequest(stream);
                            if (req == null) return;

                            string origin;
                            req.Headers.TryGetValue("origin", out origin);
                            if (!string.IsNullOrEmpty(origin) && !_allowedOrigins.Contains(origin))
                            {
                                WriteJsonResponse(stream, 403, "Forbidden", null, new Dictionary<string, object>
                                {
                                    { "code", "ORIGEN_NO_PERMITIDO" },
                                    { "message", "Origen no autorizado en puente local DNIe." }
                                });
                                return;
                            }
                            allowedOriginForError = origin;

                            if (string.Equals(req.Method, "OPTIONS", StringComparison.OrdinalIgnoreCase))
                            {
                                WriteNoContentResponse(stream, origin);
                                return;
                            }

                            string pathOnly = req.Path;
                            int qIdx = pathOnly.IndexOf('?');
                            if (qIdx >= 0) pathOnly = pathOnly.Substring(0, qIdx);

                            if (string.Equals(req.Method, "GET", StringComparison.OrdinalIgnoreCase) &&
                                (string.Equals(pathOnly, "/estado", StringComparison.OrdinalIgnoreCase) ||
                                 string.Equals(pathOnly, "/health", StringComparison.OrdinalIgnoreCase)))
                            {
                                EstadoLectorPayload payload = PcScBridgeService.ObtenerEstadoCacheado(false);
                                WriteJsonResponse(stream, 200, "OK", origin, payload);
                                return;
                            }

                            if (string.Equals(req.Method, "POST", StringComparison.OrdinalIgnoreCase) &&
                                string.Equals(pathOnly, "/firmar", StringComparison.OrdinalIgnoreCase))
                            {
                                if (Interlocked.CompareExchange(ref _signingInProgress, 1, 0) != 0)
                                {
                                    WriteJsonResponse(stream, 409, "Conflict", origin, new Dictionary<string, object>
                                    {
                                        { "code", "FIRMA_EN_PROGRESO" },
                                        { "message", "Ya hay una ventana de PIN DNIe abierta. Complétala o cancélala antes de volver a intentar." }
                                    });
                                    return;
                                }

                                try
                                {
                                    Dictionary<string, object> body = ParseJsonBody(req.Body);

                                    string hashRaw = (GetStr(body, "hashSha256") ?? GetStr(body, "hashHex") ?? "").Trim();
                                    if (!Regex.IsMatch(hashRaw, "^[0-9a-fA-F]{64}$"))
                                    {
                                        WriteJsonResponse(stream, 400, "Bad Request", origin, new Dictionary<string, object>
                                        {
                                            { "code", "HASH_INVALIDO" },
                                            { "message", "Se requiere hashSha256 hexadecimal válido de 64 caracteres." }
                                        });
                                        return;
                                    }

                                    string thumbRaw = (GetStr(body, "thumbprint") ?? GetStr(body, "certificadoId") ?? "").Trim();
                                    string thumbObjetivo = Regex.IsMatch(thumbRaw, "^[0-9a-fA-F]{40,64}$")
                                        ? thumbRaw.ToLowerInvariant()
                                        : null;

                                    ResultadoFirmaPayload firmado = EjecutarFirmaEnHiloSta(hashRaw, thumbObjetivo);

                                    using (var certObj = new X509Certificate2(PcScBridgeService.PemToDer(firmado.certificadoPem)))
                                    {
                                        bool firmaValida = VerificarFirmaRsaSha256(hashRaw, firmado.firmaB64, certObj);
                                        if (!firmaValida)
                                        {
                                            WriteJsonResponse(stream, 422, "Unprocessable Entity", origin, new Dictionary<string, object>
                                            {
                                                { "code", "FIRMA_HARDWARE_NO_VERIFICABLE" },
                                                { "message", "La firma devuelta por el chip no superó la verificación criptográfica RSA-SHA256." }
                                            });
                                            return;
                                        }
                                    }

                                    WriteJsonResponse(stream, 200, "OK", origin, firmado);
                                    return;
                                }
                                finally
                                {
                                    Interlocked.Exchange(ref _signingInProgress, 0);
                                }
                            }

                            WriteJsonResponse(stream, 404, "Not Found", origin, new Dictionary<string, object>
                            {
                                { "code", "RUTA_NO_ENCONTRADA" },
                                { "message", "Ruta no soportada en puente local DNIe." }
                            });
                        }
                        catch (IOException)
                        {
                            // Conexión cerrada o cancelada por el navegador antes de completar la lectura/escritura
                        }
                        catch (SocketException)
                        {
                        }
                        catch (ObjectDisposedException)
                        {
                        }
                        catch (AppBridgeException ex)
                        {
                            ConectorLog.Write("http_err status=" + ex.StatusCode + " code=" + ex.Code);
                            WriteJsonResponse(stream, ex.StatusCode, "Error", allowedOriginForError, new Dictionary<string, object>
                            {
                                { "code", ex.Code },
                                { "message", ex.Message }
                            });
                        }
                        catch (Exception ex)
                        {
                            ConectorLog.Write("http_500 ex=" + ex.GetType().Name + " msg=" + ex.Message);
                            WriteJsonResponse(stream, 500, "Internal Server Error", allowedOriginForError, new Dictionary<string, object>
                            {
                                { "code", "ERROR_PUENTE_LOCAL" },
                                { "message", ex.Message }
                            });
                        }
                    }
                }
            }
            catch
            {
                // Garantiza que una excepción de red en un hilo de cliente nunca aborte el proceso de bandeja
            }
        }

        private static ResultadoFirmaPayload EjecutarFirmaEnHiloSta(string hashHex, string thumbObjetivo)
        {
            ResultadoFirmaPayload res = null;
            Exception captured = null;
            var thread = new Thread(delegate()
            {
                try
                {
                    res = PcScBridgeService.FirmarHashConWindowsKsp(hashHex, thumbObjetivo);
                }
                catch (Exception ex)
                {
                    captured = ex;
                }
            });
            thread.SetApartmentState(ApartmentState.STA);
            thread.IsBackground = true;
            thread.Start();
            thread.Join(120000);

            if (thread.IsAlive)
            {
                throw new AppBridgeException(504, "TIMEOUT_FIRMA_DNIE", "Se agotó el tiempo de espera para completar la firma con DNIe.");
            }
            if (captured != null) throw captured;
            return res;
        }

        private static bool VerificarFirmaRsaSha256(string hashHex, string firmaB64, X509Certificate2 cert)
        {
            try
            {
                byte[] inputBytes = PcScBridgeService.HexToBytes(hashHex);
                byte[] sigBytes = Convert.FromBase64String(firmaB64);
                using (RSA rsaPub = cert.GetRSAPublicKey())
                {
                    if (rsaPub == null) return false;
                    return rsaPub.VerifyData(inputBytes, sigBytes, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
                }
            }
            catch
            {
                return false;
            }
        }

        private Dictionary<string, object> ParseJsonBody(string rawBody)
        {
            if (string.IsNullOrWhiteSpace(rawBody)) return new Dictionary<string, object>();
            object parsed = _json.DeserializeObject(rawBody);
            var dict = parsed as Dictionary<string, object>;
            if (dict == null) throw new AppBridgeException(400, "JSON_INVALIDO", "El cuerpo JSON no es un objeto válido.");
            return dict;
        }

        private static string GetStr(Dictionary<string, object> dict, string key)
        {
            object val;
            if (dict != null && dict.TryGetValue(key, out val) && val != null)
            {
                return val.ToString();
            }
            return null;
        }

        private sealed class HttpRequestData
        {
            public string Method;
            public string Path;
            public Dictionary<string, string> Headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            public string Body = "";
        }

        private static HttpRequestData ReadHttpRequest(NetworkStream stream)
        {
            var mem = new MemoryStream();
            var buf = new byte[4096];
            int headerEnd = -1;

            while (headerEnd < 0)
            {
                int read = stream.Read(buf, 0, buf.Length);
                if (read <= 0) return null;
                mem.Write(buf, 0, read);
                if (mem.Length > 65536) throw new AppBridgeException(413, "PAYLOAD_GRANDE", "Solicitud demasiado grande.");
                headerEnd = FindHeaderEnd(mem.GetBuffer(), (int)mem.Length);
            }

            byte[] allSoFar = mem.GetBuffer();
            int totalSoFar = (int)mem.Length;
            string headerText = Encoding.ASCII.GetString(allSoFar, 0, headerEnd);
            string[] lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
            if (lines.Length == 0) return null;

            string[] reqLine = lines[0].Split(' ');
            if (reqLine.Length < 2) return null;

            var req = new HttpRequestData
            {
                Method = reqLine[0].Trim(),
                Path = reqLine[1].Trim()
            };

            for (int i = 1; i < lines.Length; i++)
            {
                int colon = lines[i].IndexOf(':');
                if (colon > 0)
                {
                    string k = lines[i].Substring(0, colon).Trim().ToLowerInvariant();
                    string v = lines[i].Substring(colon + 1).Trim();
                    req.Headers[k] = v;
                }
            }

            int contentLength = 0;
            string clStr;
            if (req.Headers.TryGetValue("content-length", out clStr))
            {
                int.TryParse(clStr, out contentLength);
            }
            if (contentLength > 65536) throw new AppBridgeException(413, "PAYLOAD_GRANDE", "Payload demasiado grande para el puente DNIe.");

            int bodyStart = headerEnd + 4;
            int bodyAlready = totalSoFar - bodyStart;
            while (bodyAlready < contentLength)
            {
                int read = stream.Read(buf, 0, buf.Length);
                if (read <= 0) break;
                mem.Write(buf, 0, read);
                bodyAlready += read;
            }

            if (contentLength > 0 && mem.Length >= bodyStart + contentLength)
            {
                req.Body = Encoding.UTF8.GetString(mem.GetBuffer(), bodyStart, contentLength);
            }
            return req;
        }

        private static int FindHeaderEnd(byte[] data, int len)
        {
            for (int i = 0; i <= len - 4; i++)
            {
                if (data[i] == '\r' && data[i + 1] == '\n' && data[i + 2] == '\r' && data[i + 3] == '\n')
                {
                    return i;
                }
            }
            return -1;
        }

        private static void AppendCorsHeaders(StringBuilder sb, string origin)
        {
            if (!string.IsNullOrEmpty(origin))
            {
                sb.Append("Access-Control-Allow-Origin: ").Append(origin).Append("\r\n");
                sb.Append("Vary: Origin\r\n");
            }
            sb.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n");
            sb.Append("Access-Control-Allow-Headers: Content-Type, Accept\r\n");
            sb.Append("Access-Control-Allow-Private-Network: true\r\n");
        }

        private static void WriteNoContentResponse(NetworkStream stream, string origin)
        {
            var sb = new StringBuilder();
            sb.Append("HTTP/1.1 204 No Content\r\n");
            AppendCorsHeaders(sb, origin);
            sb.Append("Content-Length: 0\r\n");
            sb.Append("Connection: close\r\n\r\n");
            byte[] raw = Encoding.ASCII.GetBytes(sb.ToString());
            try
            {
                stream.Write(raw, 0, raw.Length);
                stream.Flush();
            }
            catch (IOException) { }
            catch (SocketException) { }
            catch (ObjectDisposedException) { }
        }

        private void WriteJsonResponse(NetworkStream stream, int status, string reason, string origin, object payload)
        {
            string jsonText = _json.Serialize(payload);
            byte[] bodyBytes = Encoding.UTF8.GetBytes(jsonText);

            var sb = new StringBuilder();
            sb.Append("HTTP/1.1 ").Append(status).Append(' ').Append(reason).Append("\r\n");
            AppendCorsHeaders(sb, origin);
            sb.Append("Content-Type: application/json; charset=utf-8\r\n");
            sb.Append("Cache-Control: no-store\r\n");
            sb.Append("Content-Length: ").Append(bodyBytes.Length).Append("\r\n");
            sb.Append("Connection: close\r\n\r\n");

            byte[] headerBytes = Encoding.ASCII.GetBytes(sb.ToString());
            try
            {
                stream.Write(headerBytes, 0, headerBytes.Length);
                stream.Write(bodyBytes, 0, bodyBytes.Length);
                stream.Flush();
            }
            catch (IOException) { }
            catch (SocketException) { }
            catch (ObjectDisposedException) { }
        }
    }

    internal sealed class AppBridgeException : Exception
    {
        public int StatusCode { get; private set; }
        public string Code { get; private set; }

        public AppBridgeException(int statusCode, string code, string message) : base(message)
        {
            StatusCode = statusCode;
            Code = code;
        }
    }

    public sealed class CertificadoBridgeDto
    {
        public string id;
        public string subject;
        public string issuer;
        public string serialNumber;
        public string thumbprint;
        public string validFrom;
        public string validTo;
        public string dni;
        public string nombreCompleto;
        public string algoritmo;
        public bool esVigente;
        public string pem;
    }

    public sealed class EstadoLectorPayload
    {
        public string estado;
        public string mensaje;
        public string lectorNombre;
        public bool tarjetaDetectada;
        public List<CertificadoBridgeDto> certificados = new List<CertificadoBridgeDto>();
    }

    public sealed class ResultadoFirmaPayload
    {
        public string hashSha256;
        public string firmaB64;
        public string certificadoPem;
        public string algoritmo;
        public string proveedor;
        public string thumbprint;
        public string dniTitular;
        public string nombreTitular;
        public string lectorNombre;
    }

    internal static class PcScBridgeService
    {
        private static readonly object CacheLock = new object();
        private static EstadoLectorPayload _cachePayload;
        private static string _cacheReaderName;
        private static string _cacheAtrHex;
        private static List<CachedSlotInfo> _cacheSlots;
        private static readonly Dictionary<string, string> WinningComboByAtr = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        private sealed class CachedSlotInfo
        {
            public SigdNative.SigdCardSlot Slot;
            public byte[] Der;
            public string Thumbprint;
            public bool IsSigning;
            public bool Vigente;
        }

        private sealed class FastReaderProbe
        {
            public List<string> LectoresDetectados = new List<string>();
            public string LectorConTarjeta;
            public string AtrHex;
            public bool TarjetaPresente;
            public bool TarjetaMute;
        }

        public static void InvalidarCache()
        {
            lock (CacheLock)
            {
                _cachePayload = null;
                _cacheReaderName = null;
                _cacheAtrHex = null;
                _cacheSlots = null;
            }
        }

        private static FastReaderProbe ProbeCurrentReadersFast(IntPtr ctx)
        {
            var probe = new FastReaderProbe();
            uint listLen = 0;
            uint rcList = SigdNative.SCardListReadersW(ctx, null, null, ref listLen);
            if (rcList != 0 || listLen == 0) return probe;

            var buf = new char[listLen];
            rcList = SigdNative.SCardListReadersW(ctx, null, buf, ref listLen);
            if (rcList != 0) return probe;

            string[] names = new string(buf).Split(new[] { '\0' }, StringSplitOptions.RemoveEmptyEntries);
            foreach (string rawName in names)
            {
                string name = rawName.Trim();
                if (string.IsNullOrEmpty(name)) continue;
                probe.LectoresDetectados.Add(name);

                IntPtr ptr = Marshal.StringToHGlobalUni(name);
                try
                {
                    var st = new SigdNative.SCARD_READERSTATE
                    {
                        szReader = ptr,
                        dwCurrentState = 0,
                        rgbAtr = new byte[36]
                    };
                    uint rcS = SigdNative.SCardGetStatusChangeW(ctx, 0, ref st, 1);
                    bool present = rcS == 0 && (st.dwEventState & 0x20) != 0;
                    bool mute = rcS == 0 && (st.dwEventState & 0x200) != 0;
                    if (present)
                    {
                        probe.TarjetaPresente = true;
                        if (probe.LectorConTarjeta == null)
                        {
                            probe.LectorConTarjeta = name;
                            if (st.cbAtr > 0 && st.cbAtr <= 36)
                            {
                                probe.AtrHex = BitConverter.ToString(st.rgbAtr, 0, (int)st.cbAtr);
                            }
                        }
                    }
                    if (mute) probe.TarjetaMute = true;
                }
                finally
                {
                    Marshal.FreeHGlobal(ptr);
                }
            }
            return probe;
        }

        public static EstadoLectorPayload ObtenerEstadoCacheado(bool forceRefresh)
        {
            lock (CacheLock)
            {
                if (!forceRefresh && _cachePayload != null && _cachePayload.estado == "CERTIFICADO_VALIDO" &&
                    !string.IsNullOrEmpty(_cacheReaderName) && !string.IsNullOrEmpty(_cacheAtrHex))
                {
                    IntPtr ctxFast = IntPtr.Zero;
                    uint rcFast = SigdNative.SCardEstablishContext(2, IntPtr.Zero, IntPtr.Zero, out ctxFast);
                    try
                    {
                        if (rcFast == 0 && ctxFast != IntPtr.Zero)
                        {
                            FastReaderProbe probe = ProbeCurrentReadersFast(ctxFast);
                            if (probe.TarjetaPresente && !probe.TarjetaMute &&
                                string.Equals(probe.LectorConTarjeta, _cacheReaderName, StringComparison.Ordinal) &&
                                string.Equals(probe.AtrHex, _cacheAtrHex, StringComparison.OrdinalIgnoreCase))
                            {
                                return _cachePayload;
                            }
                        }
                    }
                    finally
                    {
                        if (ctxFast != IntPtr.Zero) SigdNative.SCardReleaseContext(ctxFast);
                    }
                }

                string readerOut, atrOut;
                List<CachedSlotInfo> slotsOut;
                EstadoLectorPayload nuevo = ConsultarEstadoPcSc(out readerOut, out atrOut, out slotsOut);
                _cachePayload = nuevo;
                _cacheReaderName = readerOut;
                _cacheAtrHex = atrOut;
                _cacheSlots = slotsOut;
                return nuevo;
            }
        }

        public static byte[] HexToBytes(string hex)
        {
            if (string.IsNullOrEmpty(hex) || hex.Length % 2 != 0) throw new ArgumentException("Hex inválido.");
            var bytes = new byte[hex.Length / 2];
            for (int i = 0; i < bytes.Length; i++)
            {
                bytes[i] = Convert.ToByte(hex.Substring(i * 2, 2), 16);
            }
            return bytes;
        }

        public static byte[] PemToDer(string pem)
        {
            string b64 = pem
                .Replace("-----BEGIN CERTIFICATE-----", "")
                .Replace("-----END CERTIFICATE-----", "")
                .Replace("\r", "")
                .Replace("\n", "")
                .Trim();
            return Convert.FromBase64String(b64);
        }

        private static string DerToPem(byte[] der)
        {
            string b64 = Convert.ToBase64String(der);
            var sb = new StringBuilder();
            sb.Append("-----BEGIN CERTIFICATE-----\n");
            for (int i = 0; i < b64.Length; i += 64)
            {
                int len = Math.Min(64, b64.Length - i);
                sb.Append(b64, i, len).Append('\n');
            }
            sb.Append("-----END CERTIFICATE-----");
            return sb.ToString();
        }

        private static string ExtraerCampoRdn(string subject, string[] claves)
        {
            string alt = string.Join("|", Array.ConvertAll(claves, Regex.Escape));
            Match mQ = Regex.Match(subject, @"(?:^|,\s*|/)\s*(?:" + alt + @")=""([^""]+)""", RegexOptions.IgnoreCase);
            if (mQ.Success && !string.IsNullOrWhiteSpace(mQ.Groups[1].Value))
            {
                return mQ.Groups[1].Value.Trim();
            }
            Match mP = Regex.Match(subject, @"(?:^|,\s*|/)\s*(?:" + alt + @")=([^,/\n]+)", RegexOptions.IgnoreCase);
            return mP.Success ? mP.Groups[1].Value.Trim() : "";
        }

        private static void ExtraerDniYNombre(string subject, out string dni, out string nombreCompleto)
        {
            string sn = ExtraerCampoRdn(subject, new[] { "SN", "SURNAME", "OID.2.5.4.4", "2.5.4.4" });
            string given = ExtraerCampoRdn(subject, new[] { "G", "GN", "GIVENNAME", "OID.2.5.4.42", "2.5.4.42" });
            string cn = ExtraerCampoRdn(subject, new[] { "CN" });
            string serial = ExtraerCampoRdn(subject, new[] { "SERIALNUMBER", "OID.2.5.4.5", "2.5.4.5" });

            dni = "";
            string serialLimpio = Regex.Replace(serial, @"^(?:DNI|PNOPE|IDCPE)[:\-\s]*", "", RegexOptions.IgnoreCase).Trim();
            if (Regex.IsMatch(serialLimpio, @"^\d{8}$"))
            {
                dni = serialLimpio;
            }
            else
            {
                Match mCn = Regex.Match(cn, @"\b(\d{8})\b");
                if (!mCn.Success) mCn = Regex.Match(subject, @"\b(\d{8})\b");
                if (mCn.Success) dni = mCn.Groups[1].Value;
            }

            if (!string.IsNullOrEmpty(sn) && !string.IsNullOrEmpty(given))
            {
                nombreCompleto = Regex.Replace(sn + " " + given, @"\s+", " ").Trim();
            }
            else
            {
                string limpio = Regex.Replace(cn, @"\((?:FIR|FIRMA|AUT|CIF|FA)\)|\b(?:FIR|FIRMA|AUT|CIF|FA|P_FAU|P_FA)\b", "", RegexOptions.IgnoreCase);
                limpio = Regex.Replace(limpio, @"\b\d{8}\b|\bhard\b", "", RegexOptions.IgnoreCase);
                nombreCompleto = Regex.Replace(limpio, @"\s+", " ").Trim();
            }
        }

        private sealed class CertKeyMeta
        {
            public string Ku = "";
            public bool IsEncOnly;
            public bool IsSigning;
            public string Provider = "";
            public bool SilentOk = true;
        }

        private static CertKeyMeta GetCertKeyInfo(X509Certificate2 cert, bool checkSilentPresence)
        {
            var meta = new CertKeyMeta();
            foreach (X509Extension ext in cert.Extensions)
            {
                var kuExt = ext as X509KeyUsageExtension;
                if (kuExt != null)
                {
                    meta.Ku = kuExt.KeyUsages.ToString();
                    break;
                }
            }

            meta.IsEncOnly = ((meta.Ku.IndexOf("KeyEncipherment", StringComparison.OrdinalIgnoreCase) >= 0 ||
                               meta.Ku.IndexOf("DataEncipherment", StringComparison.OrdinalIgnoreCase) >= 0) &&
                              meta.Ku.IndexOf("NonRepudiation", StringComparison.OrdinalIgnoreCase) < 0 &&
                              meta.Ku.IndexOf("DigitalSignature", StringComparison.OrdinalIgnoreCase) < 0) ||
                             Regex.IsMatch(cert.Subject, @"\bCIF\b", RegexOptions.IgnoreCase);

            meta.IsSigning = meta.Ku.IndexOf("NonRepudiation", StringComparison.OrdinalIgnoreCase) >= 0 ||
                             (Regex.IsMatch(cert.Subject, @"\bFIR(?:MA)?\b|\(FA\)|_FA\b|P_FA", RegexOptions.IgnoreCase) &&
                              !Regex.IsMatch(cert.Subject, @"\b(AUT|CIF)\b", RegexOptions.IgnoreCase));

            if (!cert.HasPrivateKey)
            {
                meta.SilentOk = false;
                return meta;
            }

            RSA rsa = null;
            try
            {
                rsa = cert.GetRSAPrivateKey();
                var cngRsa = rsa as RSACng;
                if (cngRsa != null)
                {
                    meta.Provider = cngRsa.Key.Provider != null ? cngRsa.Key.Provider.Provider : "";
                    if (checkSilentPresence)
                    {
                        CngKey silentKey = null;
                        try
                        {
                            silentKey = CngKey.Open(cngRsa.Key.KeyName, cngRsa.Key.Provider, CngKeyOpenOptions.Silent);
                            meta.SilentOk = silentKey != null;
                        }
                        catch
                        {
                            meta.SilentOk = false;
                        }
                        finally
                        {
                            if (silentKey != null) silentKey.Dispose();
                        }
                    }
                }
                else
                {
                    var cspRsa = rsa as RSACryptoServiceProvider;
                    if (cspRsa != null)
                    {
                        meta.Provider = cspRsa.CspKeyContainerInfo != null ? cspRsa.CspKeyContainerInfo.ProviderName : "";
                        if (checkSilentPresence)
                        {
                            meta.SilentOk = !string.IsNullOrWhiteSpace(meta.Provider);
                        }
                    }
                    else
                    {
                        meta.SilentOk = false;
                    }
                }
            }
            catch
            {
                meta.SilentOk = false;
            }
            finally
            {
                if (rsa != null)
                {
                    try { rsa.Dispose(); } catch { }
                }
            }

            return meta;
        }

        private sealed class DiscoveredCertItem
        {
            public SigdNative.SigdCardSlot Slot;
            public byte[] Der;
            public X509Certificate2 Cert;
            public CertKeyMeta Meta;
            public bool IsSigning;
            public bool Vigente;
        }

        private static List<DiscoveredCertItem> ConvertDiscoveryToItems(SigdNative.SigdCardDiscovery discovery, DateTime ahora)
        {
            var items = new List<DiscoveredCertItem>();
            var thumbs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (SigdNative.SigdCardSlot sl in discovery.Slots)
            {
                try
                {
                    var x509 = new X509Certificate2(sl.DerBytes);
                    CertKeyMeta meta = GetCertKeyInfo(x509, false);
                    if (meta.IsEncOnly)
                    {
                        x509.Dispose();
                        continue;
                    }
                    string tp = (x509.Thumbprint ?? "").ToUpperInvariant();
                    if (thumbs.Add(tp))
                    {
                        items.Add(new DiscoveredCertItem
                        {
                            Slot = sl,
                            Der = sl.DerBytes,
                            Cert = x509,
                            Meta = meta,
                            IsSigning = meta.IsSigning,
                            Vigente = x509.NotBefore <= ahora && x509.NotAfter >= ahora
                        });
                    }
                    else
                    {
                        x509.Dispose();
                    }
                }
                catch { }
            }
            return items;
        }

        private static EstadoLectorPayload ConsultarEstadoPcSc(out string readerOut, out string atrOut, out List<CachedSlotInfo> slotsOut)
        {
            DateTime ahora = DateTime.Now;
            var lectoresDetectados = new List<string>();
            string lectorConTarjeta = null;
            string atrDetectado = null;
            bool tarjetaPresente = false;
            bool tarjetaMute = false;
            var certsDto = new List<CertificadoBridgeDto>();
            var thumbsSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var discoveredSlotsCache = new List<CachedSlotInfo>();

            IntPtr ctx = IntPtr.Zero;
            uint rcCtx = SigdNative.SCardEstablishContext(2, IntPtr.Zero, IntPtr.Zero, out ctx);
            try
            {
                if (rcCtx == 0 && ctx != IntPtr.Zero)
                {
                    FastReaderProbe probe = ProbeCurrentReadersFast(ctx);
                    lectoresDetectados = probe.LectoresDetectados;
                    lectorConTarjeta = probe.LectorConTarjeta;
                    atrDetectado = probe.AtrHex;
                    tarjetaPresente = probe.TarjetaPresente;
                    tarjetaMute = probe.TarjetaMute;

                    if (!string.IsNullOrEmpty(lectorConTarjeta))
                    {
                        IntPtr hCard = IntPtr.Zero;
                        uint proto = 0;
                        uint rcConn = SigdNative.ConnectSharedWithRetry(ctx, lectorConTarjeta, out hCard, out proto);
                        if (rcConn == 0 && hCard != IntPtr.Zero)
                        {
                            try
                            {
                                if (SigdNative.SCardBeginTransaction(hCard) == 0)
                                {
                                    try
                                    {
                                        List<byte[]> aids = SigdNative.GetSigdAidList(SigdNative.DiscoverEfDirAids(hCard, proto));
                                        SigdNative.SigdCardDiscovery discovery = SigdNative.DiscoverCardCertificates(hCard, proto, aids);
                                        List<DiscoveredCertItem> items = ConvertDiscoveryToItems(discovery, ahora);

                                        items.Sort(delegate(DiscoveredCertItem a, DiscoveredCertItem b)
                                        {
                                            int c1 = (b.IsSigning && b.Vigente ? 1 : 0).CompareTo(a.IsSigning && a.Vigente ? 1 : 0);
                                            if (c1 != 0) return c1;
                                            return (b.Vigente ? 1 : 0).CompareTo(a.Vigente ? 1 : 0);
                                        });

                                        foreach (DiscoveredCertItem item in items)
                                        {
                                            string tp = (item.Cert.Thumbprint ?? "").ToUpperInvariant();
                                            if (thumbsSeen.Add(tp))
                                            {
                                                discoveredSlotsCache.Add(new CachedSlotInfo
                                                {
                                                    Slot = item.Slot,
                                                    Der = item.Der,
                                                    Thumbprint = tp,
                                                    IsSigning = item.IsSigning,
                                                    Vigente = item.Vigente
                                                });

                                                string dni, nombre;
                                                ExtraerDniYNombre(item.Cert.Subject, out dni, out nombre);
                                                certsDto.Add(new CertificadoBridgeDto
                                                {
                                                    id = tp,
                                                    subject = item.Cert.Subject,
                                                    issuer = item.Cert.Issuer,
                                                    serialNumber = item.Cert.SerialNumber,
                                                    thumbprint = tp.ToLowerInvariant(),
                                                    validFrom = item.Cert.NotBefore.ToUniversalTime().ToString("o"),
                                                    validTo = item.Cert.NotAfter.ToUniversalTime().ToString("o"),
                                                    dni = string.IsNullOrEmpty(dni) ? null : dni,
                                                    nombreCompleto = string.IsNullOrEmpty(nombre) ? item.Cert.Subject : nombre,
                                                    algoritmo = "SHA256withRSA",
                                                    esVigente = item.Vigente,
                                                    pem = DerToPem(item.Der)
                                                });
                                            }
                                            item.Cert.Dispose();
                                        }
                                    }
                                    finally
                                    {
                                        SigdNative.SCardEndTransaction(hCard, 0);
                                    }
                                }
                            }
                            finally
                            {
                                SigdNative.SCardDisconnect(hCard, 0);
                            }
                        }

                        if (certsDto.Count == 0)
                        {
                            try
                            {
                                using (var store = new X509Store("My", StoreLocation.CurrentUser))
                                {
                                    store.Open(OpenFlags.ReadOnly);
                                    foreach (X509Certificate2 c in store.Certificates)
                                    {
                                        CertKeyMeta meta = GetCertKeyInfo(c, true);
                                        bool esSmartCard = Regex.IsMatch(meta.Provider ?? "", "Smart Card|Athena|RENIEC|Bit4id|Gemalto|Oberthur|IDEMIA|DNIe", RegexOptions.IgnoreCase) ||
                                                           Regex.IsMatch(c.Issuer ?? "", "RENIEC|ECEP|Bit4id", RegexOptions.IgnoreCase);
                                        if (meta.SilentOk && !meta.IsEncOnly && esSmartCard)
                                        {
                                            string tp = (c.Thumbprint ?? "").ToUpperInvariant();
                                            if (thumbsSeen.Add(tp))
                                            {
                                                string dni, nombre;
                                                ExtraerDniYNombre(c.Subject, out dni, out nombre);
                                                certsDto.Add(new CertificadoBridgeDto
                                                {
                                                    id = tp,
                                                    subject = c.Subject,
                                                    issuer = c.Issuer,
                                                    serialNumber = c.SerialNumber,
                                                    thumbprint = tp.ToLowerInvariant(),
                                                    validFrom = c.NotBefore.ToUniversalTime().ToString("o"),
                                                    validTo = c.NotAfter.ToUniversalTime().ToString("o"),
                                                    dni = string.IsNullOrEmpty(dni) ? null : dni,
                                                    nombreCompleto = string.IsNullOrEmpty(nombre) ? c.Subject : nombre,
                                                    algoritmo = "SHA256withRSA",
                                                    esVigente = c.NotBefore <= ahora && c.NotAfter >= ahora,
                                                    pem = DerToPem(c.RawData)
                                                });
                                            }
                                        }
                                    }
                                }
                            }
                            catch { }
                        }
                    }
                }
            }
            finally
            {
                if (ctx != IntPtr.Zero) SigdNative.SCardReleaseContext(ctx);
            }

            readerOut = lectorConTarjeta;
            atrOut = atrDetectado;
            slotsOut = discoveredSlotsCache;

            string lectorNombre = lectorConTarjeta ?? (lectoresDetectados.Count > 0 ? lectoresDetectados[0] : null);
            var payload = new EstadoLectorPayload
            {
                lectorNombre = lectorNombre,
                tarjetaDetectada = tarjetaPresente,
                certificados = certsDto
            };

            if (certsDto.Count > 0)
            {
                CertificadoBridgeDto principal = certsDto.Find(delegate(CertificadoBridgeDto c) { return c.esVigente; }) ?? certsDto[0];
                payload.estado = "CERTIFICADO_VALIDO";
                payload.mensaje = string.Format(
                    "Lector activo ({0}) y certificado real detectado ({1} · DNI {2}). Listo para firmar con diálogo PIN nativo de Windows.",
                    lectorNombre ?? "Lector PC/SC",
                    principal.nombreCompleto,
                    principal.dni ?? "—"
                );
            }
            else if (tarjetaPresente && tarjetaMute)
            {
                payload.estado = "LECTOR_PRESENTE_SIN_TARJETA";
                payload.mensaje = "Se detectó tarjeta en el lector pero el chip no responde (revise inserción o limpie el chip).";
            }
            else if (tarjetaPresente)
            {
                payload.estado = "TARJETA_PRESENTE";
                payload.mensaje = "Tarjeta detectada en " + (lectorNombre ?? "el lector") + ", pero aún no se leyó un certificado de firma válido.";
            }
            else if (lectoresDetectados.Count > 0)
            {
                payload.estado = "LECTOR_PRESENTE_SIN_TARJETA";
                payload.mensaje = "Lector conectado (" + lectorNombre + "), inserte su DNI electrónico con el chip hacia arriba.";
            }
            else
            {
                payload.estado = "LECTOR_NO_PRESENTE";
                payload.mensaje = "No se detectó ningún lector de tarjetas inteligente USB conectado.";
            }

            return payload;
        }

        public static ResultadoFirmaPayload FirmarHashConWindowsKsp(string hashHex, string thumbObjetivo)
        {
            var swTotal = Stopwatch.StartNew();
            byte[] bytesParaFirmar = HexToBytes(hashHex);
            DateTime ahora = DateTime.Now;
            var aidPathSeleccionado = new byte[][] { new byte[] { 0xE8, 0x28, 0xBD, 0x08, 0x0F, 0xD2, 0x50, 0x47, 0x65, 0x6E, 0x65, 0x72, 0x69, 0x63 } };

            IntPtr ctx = IntPtr.Zero;
            uint rcCtx = SigdNative.SCardEstablishContext(2, IntPtr.Zero, IntPtr.Zero, out ctx);
            if (rcCtx != 0 || ctx == IntPtr.Zero)
            {
                throw new AppBridgeException(500, "LECTOR_CONTEXTO_PCSC", string.Format("No se pudo abrir contexto PC/SC (0x{0:X8}).", rcCtx));
            }

            try
            {
                var swStep = Stopwatch.StartNew();
                FastReaderProbe probe = ProbeCurrentReadersFast(ctx);
                long probeMs = swStep.ElapsedMilliseconds;
                if (probe.LectoresDetectados.Count == 0)
                {
                    throw new AppBridgeException(422, "LECTOR_NO_PRESENTE", "No se detectó ninguna lectora DNIe conectada.");
                }

                string lectorObjetivo = probe.LectorConTarjeta;
                string atrActual = probe.AtrHex;
                if (string.IsNullOrEmpty(lectorObjetivo))
                {
                    throw new AppBridgeException(422, "SIN_TARJETA_DNIE", "Inserte su DNI electrónico en la lectora USB antes de firmar.");
                }

                bool iasDetectado = false;
                bool usoCacheSlots = false;
                SigdNative.SigdCardSlot slotSeleccionado = null;
                X509Certificate2 certSeleccionado = null;
                int? intentosRestantes = null;

                List<CachedSlotInfo> slotsCacheHit = null;
                lock (CacheLock)
                {
                    if (_cacheSlots != null && _cacheSlots.Count > 0 &&
                        string.Equals(_cacheReaderName, lectorObjetivo, StringComparison.Ordinal) &&
                        !string.IsNullOrEmpty(atrActual) &&
                        string.Equals(_cacheAtrHex, atrActual, StringComparison.OrdinalIgnoreCase))
                    {
                        slotsCacheHit = new List<CachedSlotInfo>(_cacheSlots);
                    }
                }

                if (slotsCacheHit != null)
                {
                    CachedSlotInfo hit = !string.IsNullOrEmpty(thumbObjetivo)
                        ? slotsCacheHit.Find(delegate(CachedSlotInfo s) { return string.Equals(s.Thumbprint, thumbObjetivo, StringComparison.OrdinalIgnoreCase); })
                        : (slotsCacheHit.Find(delegate(CachedSlotInfo s) { return s.IsSigning && s.Vigente; })
                           ?? slotsCacheHit.Find(delegate(CachedSlotInfo s) { return s.Vigente; })
                           ?? slotsCacheHit[0]);

                    if (hit != null)
                    {
                        usoCacheSlots = true;
                        iasDetectado = true;
                        slotSeleccionado = hit.Slot;
                        aidPathSeleccionado = hit.Slot.AidPath;
                        certSeleccionado = new X509Certificate2(hit.Der);
                        if (certSeleccionado.NotBefore > ahora || certSeleccionado.NotAfter < ahora)
                        {
                            throw new AppBridgeException(422, "TARJETA_CERTIFICADO_VENCIDO", "El certificado del DNIe insertado se encuentra vencido.");
                        }
                    }
                }

                ConectorLog.Write(string.Format("sign_begin probe_ms={0} cache_hit={1}", probeMs, usoCacheSlots));

                if (!usoCacheSlots)
                {
                    IntPtr hPre = IntPtr.Zero;
                    uint protoPre = 0;
                    uint rcPre = SigdNative.ConnectSharedWithRetry(ctx, lectorObjetivo, out hPre, out protoPre);
                    if (rcPre != 0 || hPre == IntPtr.Zero)
                    {
                        throw new AppBridgeException(422, "SCARD_CONNECT_ERROR", string.Format("No se pudo conectar con la tarjeta (0x{0:X8}).", rcPre));
                    }

                    try
                    {
                        uint rcTxPre = SigdNative.SCardBeginTransaction(hPre);
                        if (rcTxPre != 0)
                        {
                            throw new AppBridgeException(422, "SCARD_TX_ERROR", string.Format("No se pudo iniciar transacción PC/SC (0x{0:X8}).", rcTxPre));
                        }

                        try
                        {
                            List<byte[]> aidList = SigdNative.GetSigdAidList(SigdNative.DiscoverEfDirAids(hPre, protoPre));
                            SigdNative.SigdCardDiscovery discoveryPre = SigdNative.DiscoverCardCertificates(hPre, protoPre, aidList);
                            List<DiscoveredCertItem> leidos = ConvertDiscoveryToItems(discoveryPre, ahora);
                            if (leidos.Count > 0)
                            {
                                iasDetectado = true;
                                DiscoveredCertItem chosen = !string.IsNullOrEmpty(thumbObjetivo)
                                    ? leidos.Find(delegate(DiscoveredCertItem it) { return string.Equals(it.Cert.Thumbprint, thumbObjetivo, StringComparison.OrdinalIgnoreCase); })
                                    : (leidos.Find(delegate(DiscoveredCertItem it) { return it.IsSigning && it.Vigente; })
                                       ?? leidos.Find(delegate(DiscoveredCertItem it) { return it.Vigente; })
                                       ?? leidos[0]);

                                if (chosen == null)
                                {
                                    throw new AppBridgeException(422, "NO_CERTIFICADO_SMARTCARD_VALIDO", "No se encontró el certificado DNIe solicitado en la tarjeta.");
                                }

                                slotSeleccionado = chosen.Slot;
                                aidPathSeleccionado = chosen.Slot.AidPath;
                                certSeleccionado = new X509Certificate2(chosen.Der);
                                foreach (DiscoveredCertItem it in leidos) it.Cert.Dispose();

                                if (certSeleccionado.NotBefore > ahora || certSeleccionado.NotAfter < ahora)
                                {
                                    throw new AppBridgeException(422, "TARJETA_CERTIFICADO_VENCIDO", "El certificado del DNIe insertado se encuentra vencido.");
                                }

                                SigdNative.SelectAidPath(hPre, protoPre, aidPathSeleccionado);
                                ushort swCtr = 0;
                                SigdNative.TransmitWithSwQuiet(hPre, protoPre, new byte[] { 0x00, 0x20, 0x00, slotSeleccionado.PinRef }, out swCtr);
                                if (swCtr == 0x6983 || swCtr == 0x63C0)
                                {
                                    throw new AppBridgeException(422, "TARJETA_PIN_BLOQUEADO", "El PIN del DNI electrónico está bloqueado.");
                                }
                                if ((swCtr & 0xFFF0) == 0x63C0)
                                {
                                    intentosRestantes = swCtr & 0x000F;
                                }
                            }
                        }
                        finally
                        {
                            SigdNative.SCardEndTransaction(hPre, 0);
                        }
                    }
                    finally
                    {
                        SigdNative.SCardDisconnect(hPre, 0);
                    }
                }

                byte[] firmaBytes = null;
                string pcscErrorDetail = null;

                X509Certificate2 certKsp = null;
                string thumbBusca = !string.IsNullOrEmpty(thumbObjetivo)
                    ? thumbObjetivo
                    : (certSeleccionado != null ? certSeleccionado.Thumbprint : "");

                using (var storeKsp = new X509Store("My", StoreLocation.CurrentUser))
                {
                    storeKsp.Open(OpenFlags.ReadOnly);
                    var candidatos = new List<X509Certificate2>();
                    foreach (X509Certificate2 c in storeKsp.Certificates)
                    {
                        if (c.NotBefore <= ahora && c.NotAfter >= ahora)
                        {
                            bool checkSilent = !(iasDetectado && !string.IsNullOrEmpty(thumbBusca) && string.Equals(c.Thumbprint, thumbBusca, StringComparison.OrdinalIgnoreCase));
                            CertKeyMeta meta = GetCertKeyInfo(c, checkSilent);
                            if (meta.IsEncOnly) continue;
                            bool esSmart = !string.IsNullOrWhiteSpace(meta.Provider) &&
                                (Regex.IsMatch(meta.Provider, "Smart Card|Athena|RENIEC|Bit4id|Gemalto|Oberthur|IDEMIA|DNIe", RegexOptions.IgnoreCase) ||
                                 Regex.IsMatch(c.Issuer ?? "", "RENIEC|ECEP|Bit4id", RegexOptions.IgnoreCase));
                            if (esSmart)
                            {
                                if (!string.IsNullOrEmpty(thumbBusca) && string.Equals(c.Thumbprint, thumbBusca, StringComparison.OrdinalIgnoreCase))
                                {
                                    certKsp = new X509Certificate2(c);
                                    break;
                                }
                                if (meta.SilentOk) candidatos.Add(c);
                            }
                        }
                    }

                    if (certKsp == null && !iasDetectado && candidatos.Count > 0)
                    {
                        certKsp = new X509Certificate2(candidatos[0]);
                    }
                }

                if (certKsp != null)
                {
                    certSeleccionado = certKsp;
                    using (RSA rsa = certSeleccionado.GetRSAPrivateKey())
                    {
                        if (rsa == null) throw new AppBridgeException(422, "SIN_CLAVE_PRIVADA_SMARTCARD", "El certificado no expone clave privada.");
                        using (var ownerForm = CrearOwnerFormTopMost())
                        {
                            ownerForm.Show();
                            ownerForm.Activate();
                            SigdNative.AllowSetForegroundWindow(-1);
                            SigdNative.SetForegroundWindow(ownerForm.Handle);
                            Application.DoEvents();

                            var cng = rsa as RSACng;
                            if (cng != null)
                            {
                                try
                                {
                                    byte[] hwndBytes = BitConverter.GetBytes(ownerForm.Handle.ToInt64());
                                    var propHwnd = new CngProperty("HWND Handle", hwndBytes, CngPropertyOptions.None);
                                    cng.Key.SetProperty(propHwnd);
                                }
                                catch { }
                            }

                            firmaBytes = rsa.SignData(bytesParaFirmar, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
                            ownerForm.Close();
                        }
                    }
                }
                else if (iasDetectado && slotSeleccionado != null && certSeleccionado != null)
                {
                    var swPinDlg = Stopwatch.StartNew();
                    byte[] pinAscii = SolicitarPinEnDialogoWindows(certSeleccionado, intentosRestantes);
                    long pinDialogMs = swPinDlg.ElapsedMilliseconds;

                    FastReaderProbe probePost = ProbeCurrentReadersFast(ctx);
                    if (!probePost.TarjetaPresente || string.IsNullOrEmpty(probePost.LectorConTarjeta) ||
                        (!string.IsNullOrEmpty(atrActual) && !string.Equals(probePost.AtrHex, atrActual, StringComparison.OrdinalIgnoreCase)))
                    {
                        Array.Clear(pinAscii, 0, pinAscii.Length);
                        throw new AppBridgeException(422, "TARJETA_CAMBIADA_DURANTE_FIRMA", "Se retiró o cambió el DNIe durante el ingreso del PIN.");
                    }

                    IntPtr hSign = IntPtr.Zero;
                    uint protoSign = 0;
                    uint rcSignConn = SigdNative.ConnectSharedWithRetry(ctx, lectorObjetivo, out hSign, out protoSign);
                    if (rcSignConn != 0 || hSign == IntPtr.Zero)
                    {
                        Array.Clear(pinAscii, 0, pinAscii.Length);
                        throw new AppBridgeException(422, "SCARD_CONNECT_SIGN", string.Format("No se pudo reconectar con la tarjeta para firmar (0x{0:X8}).", rcSignConn));
                    }

                    byte[] verifyApdu = null;
                    try
                    {
                        uint rcTxSign = SigdNative.SCardBeginTransaction(hSign);
                        if (rcTxSign != 0)
                        {
                            throw new AppBridgeException(422, "SCARD_TX_SIGN", string.Format("Error iniciando transacción de firma (0x{0:X8}).", rcTxSign));
                        }

                        try
                        {
                            if (!SigdNative.SelectAidPath(hSign, protoSign, aidPathSeleccionado))
                            {
                                throw new AppBridgeException(422, "IAS_AID_SW_6A82", "No se pudo seleccionar la aplicación PKI del DNIe.");
                            }

                            if (!usoCacheSlots)
                            {
                                byte[] derCheck = SigdNative.ReadDerFile(hSign, protoSign, slotSeleccionado.EfHi, slotSeleccionado.EfLo);
                                if (derCheck == null) throw new AppBridgeException(422, "TARJETA_CAMBIADA_DURANTE_FIRMA", "No se pudo leer el certificado del chip.");
                                using (var certCheck = new X509Certificate2(derCheck))
                                {
                                    if (!string.Equals(certCheck.Thumbprint, certSeleccionado.Thumbprint, StringComparison.OrdinalIgnoreCase))
                                    {
                                        throw new AppBridgeException(422, "TARJETA_CAMBIADA_DURANTE_FIRMA", "La tarjeta fue cambiada durante el proceso de firma.");
                                    }
                                }

                                if (!SigdNative.SelectAidPath(hSign, protoSign, aidPathSeleccionado))
                                {
                                    throw new AppBridgeException(422, "IAS_AID_SW_6A82", "No se pudo reseleccionar la aplicación PKI del DNIe.");
                                }
                            }

                            byte initAlg = slotSeleccionado.AlgRef;
                            byte kPrimary = slotSeleccionado.KeyRef;
                            byte kLocal = slotSeleccionado.LocalKeyRef;

                            ushort swMseInit = 0;
                            SigdNative.TransmitWithSw(hSign, protoSign, new byte[] { 0x00, 0x22, 0x41, 0xB6, 0x06, 0x80, 0x01, initAlg, 0x84, 0x01, kPrimary }, out swMseInit);

                            verifyApdu = new byte[5 + pinAscii.Length];
                            verifyApdu[0] = 0x00; verifyApdu[1] = 0x20; verifyApdu[2] = 0x00; verifyApdu[3] = slotSeleccionado.PinRef; verifyApdu[4] = (byte)pinAscii.Length;
                            Array.Copy(pinAscii, 0, verifyApdu, 5, pinAscii.Length);

                            ushort swPin = 0;
                            var swVerify = Stopwatch.StartNew();
                            SigdNative.TransmitWithSw(hSign, protoSign, verifyApdu, out swPin);

                            if (swPin == 0x6700 && pinAscii.Length < 12)
                            {
                                foreach (int padLen in new[] { 8, 12 })
                                {
                                    if (pinAscii.Length >= padLen) continue;
                                    foreach (byte padB in new byte[] { 0xFF, 0x00 })
                                    {
                                        Array.Clear(verifyApdu, 0, verifyApdu.Length);
                                        verifyApdu = new byte[5 + padLen];
                                        verifyApdu[0] = 0x00; verifyApdu[1] = 0x20; verifyApdu[2] = 0x00; verifyApdu[3] = slotSeleccionado.PinRef; verifyApdu[4] = (byte)padLen;
                                        for (int i = 0; i < padLen; i++) verifyApdu[5 + i] = padB;
                                        Array.Copy(pinAscii, 0, verifyApdu, 5, pinAscii.Length);
                                        SigdNative.TransmitWithSw(hSign, protoSign, verifyApdu, out swPin);
                                        if (swPin != 0x6700) break;
                                    }
                                    if (swPin != 0x6700) break;
                                }
                            }

                            long verifyPinMs = swVerify.ElapsedMilliseconds;
                            Array.Clear(pinAscii, 0, pinAscii.Length);

                            if (swPin == 0x6983 || swPin == 0x63C0)
                            {
                                throw new AppBridgeException(422, "TARJETA_PIN_BLOQUEADO", "PIN del DNI electrónico bloqueado.");
                            }
                            if ((swPin & 0xFFF0) == 0x63C0)
                            {
                                int rest = swPin & 0x000F;
                                throw new AppBridgeException(422, "PIN_INCORRECTO", "PIN incorrecto. Intentos restantes: " + rest + ".");
                            }
                            if (swPin != 0x9000)
                            {
                                throw new AppBridgeException(422, "VERIFY_PIN_ERROR", string.Format("El chip rechazó el PIN (0x{0:X4}).", swPin));
                            }

                            var swPso = Stopwatch.StartNew();

                            byte[] sha256Hash;
                            using (var sha = SHA256.Create())
                            {
                                sha256Hash = sha.ComputeHash(bytesParaFirmar);
                            }

                            byte[] diPrefix = { 0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20 };
                            byte[] digestInfo = new byte[diPrefix.Length + sha256Hash.Length];
                            Array.Copy(diPrefix, 0, digestInfo, 0, diPrefix.Length);
                            Array.Copy(sha256Hash, 0, digestInfo, diPrefix.Length, sha256Hash.Length);

                            using (RSA rsaPub = certSeleccionado.GetRSAPublicKey())
                            {
                                int modBytes = rsaPub.KeySize / 8;
                                byte[] paddedBlock = new byte[modBytes];
                                paddedBlock[0] = 0x00; paddedBlock[1] = 0x01;
                                int psLen = modBytes - 3 - digestInfo.Length;
                                for (int i = 0; i < psLen; i++) paddedBlock[2 + i] = 0xFF;
                                paddedBlock[2 + psLen] = 0x00;
                                Array.Copy(digestInfo, 0, paddedBlock, 3 + psLen, digestInfo.Length);

                                string preferredKey = null;
                                lock (CacheLock)
                                {
                                    if (!string.IsNullOrEmpty(atrActual)) WinningComboByAtr.TryGetValue(atrActual, out preferredKey);
                                }
                                var combos = BuildSignCombinations(initAlg, kPrimary, kLocal, preferredKey);
                                var trazas = new List<string>();
                                bool first = true;

                                foreach (SignCombo comb in combos)
                                {
                                    if (!first || comb.Alg != initAlg || comb.Key != kPrimary)
                                    {
                                        ushort swMse = 0;
                                        SigdNative.TransmitWithSw(hSign, protoSign, new byte[] { 0x00, 0x22, 0x41, 0xB6, 0x06, 0x80, 0x01, comb.Alg, 0x84, 0x01, comb.Key }, out swMse);
                                        if (swMse != 0x9000) continue;

                                        ushort swRePin = 0;
                                        SigdNative.TransmitWithSw(hSign, protoSign, verifyApdu, out swRePin);
                                        if (swRePin != 0x9000)
                                        {
                                            if ((swRePin & 0xFFF0) == 0x63C0)
                                            {
                                                throw new AppBridgeException(422, "PIN_INCORRECTO", "PIN incorrecto. Intentos restantes: " + (swRePin & 0x000F) + ".");
                                            }
                                            throw new AppBridgeException(422, "VERIFY_REAUTH_ERROR", string.Format("Error reautenticando PIN (0x{0:X4}).", swRePin));
                                        }
                                    }
                                    first = false;

                                    byte[] sigCand = null;
                                    ushort swOp = 0;

                                    if (comb.Mode == "DI51")
                                    {
                                        var apdu = new byte[6 + digestInfo.Length];
                                        apdu[0] = 0x00; apdu[1] = 0x2A; apdu[2] = 0x9E; apdu[3] = 0x9A; apdu[4] = (byte)digestInfo.Length;
                                        Array.Copy(digestInfo, 0, apdu, 5, digestInfo.Length);
                                        apdu[apdu.Length - 1] = 0x00;
                                        sigCand = SigdNative.TransmitWithSw(hSign, protoSign, apdu, out swOp);
                                    }
                                    else if (comb.Mode == "H32")
                                    {
                                        var apdu = new byte[6 + sha256Hash.Length];
                                        apdu[0] = 0x00; apdu[1] = 0x2A; apdu[2] = 0x9E; apdu[3] = 0x9A; apdu[4] = (byte)sha256Hash.Length;
                                        Array.Copy(sha256Hash, 0, apdu, 5, sha256Hash.Length);
                                        apdu[apdu.Length - 1] = 0x00;
                                        sigCand = SigdNative.TransmitWithSw(hSign, protoSign, apdu, out swOp);
                                    }
                                    else if (comb.Mode == "EXT256")
                                    {
                                        var apdu = new byte[7 + paddedBlock.Length + 2];
                                        apdu[0] = 0x00; apdu[1] = 0x2A; apdu[2] = 0x9E; apdu[3] = 0x9A;
                                        apdu[4] = 0x00; apdu[5] = (byte)((paddedBlock.Length >> 8) & 0xFF); apdu[6] = (byte)(paddedBlock.Length & 0xFF);
                                        Array.Copy(paddedBlock, 0, apdu, 7, paddedBlock.Length);
                                        apdu[apdu.Length - 2] = (byte)((modBytes >> 8) & 0xFF);
                                        apdu[apdu.Length - 1] = (byte)(modBytes & 0xFF);
                                        sigCand = SigdNative.TransmitWithSw(hSign, protoSign, apdu, out swOp);
                                    }
                                    else if (comb.Mode == "HASH_CDS")
                                    {
                                        var hApdu = new byte[5 + 2 + sha256Hash.Length];
                                        hApdu[0] = 0x00; hApdu[1] = 0x2A; hApdu[2] = 0x90; hApdu[3] = 0xA0; hApdu[4] = 0x22;
                                        hApdu[5] = 0x90; hApdu[6] = 0x20;
                                        Array.Copy(sha256Hash, 0, hApdu, 7, sha256Hash.Length);
                                        ushort swHash = 0;
                                        SigdNative.TransmitWithSw(hSign, protoSign, hApdu, out swHash);
                                        sigCand = SigdNative.TransmitWithSw(hSign, protoSign, new byte[] { 0x00, 0x2A, 0x9E, 0x9A, 0x00 }, out swOp);
                                    }

                                    trazas.Add(string.Format("{0}_{1:X2}_{2:X2}={3:X4}", comb.Mode, comb.Alg, comb.Key, swOp));
                                    if (swOp == 0x9000 && sigCand != null && sigCand.Length == modBytes &&
                                        rsaPub.VerifyHash(sha256Hash, sigCand, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
                                    {
                                        if (!string.IsNullOrEmpty(atrActual))
                                        {
                                            lock (CacheLock)
                                            {
                                                WinningComboByAtr[atrActual] = string.Format("{0:X2}:{1:X2}:{2}", comb.Alg, comb.Key, comb.Mode);
                                            }
                                        }
                                        firmaBytes = sigCand;
                                        break;
                                    }
                                }

                                if (firmaBytes == null)
                                {
                                    pcscErrorDetail = "El chip no generó una firma verificable (" + string.Join(";", trazas.ToArray()) + ")";
                                }
                                ConectorLog.Write(string.Format(
                                    "sign_pcsc pin_dialog_ms={0} verify_pin_ms={1} pso_cds_ms={2} total_ms={3} ok={4}",
                                    pinDialogMs,
                                    verifyPinMs,
                                    swPso.ElapsedMilliseconds,
                                    swTotal.ElapsedMilliseconds,
                                    firmaBytes != null
                                ));
                            }
                        }
                        finally
                        {
                            if (verifyApdu != null) Array.Clear(verifyApdu, 0, verifyApdu.Length);
                            SigdNative.SCardEndTransaction(hSign, 0);
                        }
                    }
                    finally
                    {
                        Array.Clear(pinAscii, 0, pinAscii.Length);
                        SigdNative.SCardDisconnect(hSign, 1);
                    }
                }

                if (firmaBytes == null)
                {
                    throw new AppBridgeException(422, "FIRMA_DNIE_FALLIDA", pcscErrorDetail ?? "No se encontró certificado DNIe válido para firmar.");
                }

                string dniTit, nombreTit;
                ExtraerDniYNombre(certSeleccionado.Subject, out dniTit, out nombreTit);

                return new ResultadoFirmaPayload
                {
                    hashSha256 = hashHex.ToLowerInvariant(),
                    firmaB64 = Convert.ToBase64String(firmaBytes),
                    certificadoPem = DerToPem(certSeleccionado.RawData),
                    algoritmo = "SHA256withRSA",
                    proveedor = "WINDOWS_SMARTCARD_KSP",
                    thumbprint = (certSeleccionado.Thumbprint ?? "").ToLowerInvariant(),
                    dniTitular = string.IsNullOrEmpty(dniTit) ? null : dniTit,
                    nombreTitular = string.IsNullOrEmpty(nombreTit) ? certSeleccionado.Subject : nombreTit,
                    lectorNombre = lectorObjetivo
                };
            }
            finally
            {
                if (ctx != IntPtr.Zero) SigdNative.SCardReleaseContext(ctx);
            }
        }

        private sealed class SignCombo
        {
            public byte Alg;
            public byte Key;
            public string Mode;
        }

        private static List<SignCombo> BuildSignCombinations(byte initAlg, byte kPrimary, byte kLocal, string preferredKey)
        {
            var raw = new List<SignCombo>
            {
                new SignCombo { Alg = initAlg, Key = kPrimary, Mode = "DI51" },
                new SignCombo { Alg = initAlg, Key = kPrimary, Mode = "H32" },
                new SignCombo { Alg = initAlg, Key = kPrimary, Mode = "EXT256" },
                new SignCombo { Alg = 0x42, Key = kPrimary, Mode = "DI51" },
                new SignCombo { Alg = 0x42, Key = kPrimary, Mode = "H32" },
                new SignCombo { Alg = 0x42, Key = kPrimary, Mode = "EXT256" },
                new SignCombo { Alg = 0x42, Key = kPrimary, Mode = "HASH_CDS" },
                new SignCombo { Alg = 0x42, Key = kLocal, Mode = "DI51" },
                new SignCombo { Alg = 0x42, Key = kLocal, Mode = "H32" },
                new SignCombo { Alg = 0x42, Key = kLocal, Mode = "EXT256" },
                new SignCombo { Alg = 0x02, Key = kLocal, Mode = "DI51" },
                new SignCombo { Alg = 0x02, Key = kLocal, Mode = "H32" },
                new SignCombo { Alg = 0x02, Key = kLocal, Mode = "EXT256" },
                new SignCombo { Alg = 0x12, Key = kPrimary, Mode = "DI51" },
                new SignCombo { Alg = 0x12, Key = kPrimary, Mode = "EXT256" }
            };

            var dedup = new List<SignCombo>();
            var seen = new HashSet<string>();
            if (!string.IsNullOrEmpty(preferredKey))
            {
                SignCombo pref = raw.Find(delegate(SignCombo c)
                {
                    return string.Equals(string.Format("{0:X2}:{1:X2}:{2}", c.Alg, c.Key, c.Mode), preferredKey, StringComparison.OrdinalIgnoreCase);
                });
                if (pref != null && seen.Add(preferredKey))
                {
                    dedup.Add(pref);
                }
            }
            foreach (SignCombo c in raw)
            {
                string key = string.Format("{0:X2}:{1:X2}:{2}", c.Alg, c.Key, c.Mode);
                if (seen.Add(key)) dedup.Add(c);
            }
            return dedup;
        }

        private static Form CrearOwnerFormTopMost()
        {
            var ownerForm = new Form();
            ownerForm.Text = "SIGD - Confirmación de PIN DNIe";
            ownerForm.FormBorderStyle = FormBorderStyle.FixedToolWindow;
            ownerForm.StartPosition = FormStartPosition.CenterScreen;
            ownerForm.TopMost = true;
            ownerForm.ShowInTaskbar = false;
            ownerForm.Opacity = 0.01;
            ownerForm.Width = 10;
            ownerForm.Height = 10;
            return ownerForm;
        }

        private sealed class PinFirmaDialog : Form
        {
            private readonly TextBox _txtPin;
            private readonly System.Windows.Forms.Timer _timeoutTimer;

            public string PinTexto
            {
                get { return _txtPin.Text; }
            }

            public PinFirmaDialog(string titular, string dni, int? intentosRestantes)
            {
                Text = "Firma Digital DNIe — IESTP \"Suiza\"";
                FormBorderStyle = FormBorderStyle.FixedDialog;
                StartPosition = FormStartPosition.CenterScreen;
                WindowState = FormWindowState.Normal;
                MaximizeBox = false;
                MinimizeBox = false;
                ShowInTaskbar = true;
                TopMost = true;
                Width = 420;
                Height = intentosRestantes.HasValue ? 235 : 215;
                Font = new Font("Segoe UI", 9.5F);
                BackColor = Color.White;
                var appIcon = ConectorMainForm.CargarIconoAplicacion();
                if (appIcon != null)
                {
                    Icon = appIcon;
                }

                var lblTitulo = new Label
                {
                    Left = 20,
                    Top = 18,
                    Width = 365,
                    Height = 22,
                    Text = "Ingrese el PIN de Firma de su DNIe",
                    Font = new Font("Segoe UI", 10.5F, FontStyle.Bold),
                    ForeColor = Color.FromArgb(17, 17, 17)
                };

                string sub = titular + (!string.IsNullOrEmpty(dni) ? " · DNI " + dni : "");
                if (intentosRestantes.HasValue)
                {
                    sub += "\r\nIntentos disponibles en el chip: " + intentosRestantes.Value;
                }

                var lblInfo = new Label
                {
                    Left = 20,
                    Top = 44,
                    Width = 365,
                    Height = intentosRestantes.HasValue ? 38 : 22,
                    Text = sub,
                    ForeColor = Color.FromArgb(82, 82, 82)
                };

                _txtPin = new TextBox
                {
                    Left = 20,
                    Top = intentosRestantes.HasValue ? 90 : 74,
                    Width = 365,
                    UseSystemPasswordChar = true,
                    MaxLength = 12,
                    Font = new Font("Segoe UI", 11F)
                };

                int yBtn = intentosRestantes.HasValue ? 136 : 120;
                var btnCancelar = new Button
                {
                    Text = "Cancelar",
                    Left = 205,
                    Top = yBtn,
                    Width = 85,
                    Height = 32,
                    DialogResult = DialogResult.Cancel
                };

                var btnFirmar = new Button
                {
                    Text = "Firmar",
                    Left = 298,
                    Top = yBtn,
                    Width = 87,
                    Height = 32,
                    DialogResult = DialogResult.OK,
                    BackColor = Color.FromArgb(24, 24, 27),
                    ForeColor = Color.White,
                    FlatStyle = FlatStyle.Flat
                };

                Controls.Add(lblTitulo);
                Controls.Add(lblInfo);
                Controls.Add(_txtPin);
                Controls.Add(btnCancelar);
                Controls.Add(btnFirmar);
                AcceptButton = btnFirmar;
                CancelButton = btnCancelar;

                _timeoutTimer = new System.Windows.Forms.Timer();
                _timeoutTimer.Interval = 115000;
                _timeoutTimer.Tick += delegate
                {
                    _timeoutTimer.Stop();
                    DialogResult = DialogResult.Cancel;
                    Close();
                };
                _timeoutTimer.Start();

                FormClosed += delegate
                {
                    _timeoutTimer.Stop();
                    _timeoutTimer.Dispose();
                };

                Shown += delegate
                {
                    uint fgTid = 0;
                    uint myTid = 0;
                    bool attached = false;
                    try
                    {
                        IntPtr fg = SigdNative.GetForegroundWindow();
                        if (fg != IntPtr.Zero)
                        {
                            uint dummyPid;
                            fgTid = SigdNative.GetWindowThreadProcessId(fg, out dummyPid);
                        }
                        myTid = SigdNative.GetCurrentThreadId();
                        if (fgTid != 0 && fgTid != myTid)
                        {
                            attached = SigdNative.AttachThreadInput(fgTid, myTid, true);
                        }
                        SigdNative.AllowSetForegroundWindow(-1);
                        SigdNative.ShowWindow(Handle, 5);
                        SigdNative.ShowWindow(Handle, 9);
                        SigdNative.SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
                        SigdNative.BringWindowToTop(Handle);
                        SigdNative.SetForegroundWindow(Handle);
                    }
                    catch { }
                    finally
                    {
                        if (attached)
                        {
                            try { SigdNative.AttachThreadInput(fgTid, myTid, false); } catch { }
                        }
                    }
                    WindowState = FormWindowState.Normal;
                    BringToFront();
                    Activate();
                    _txtPin.Focus();
                    ConectorLog.Write("pin_dialog_shown vis=" + Visible + " fg=" + (SigdNative.GetForegroundWindow() == Handle));
                };
            }

            public void ClearPin()
            {
                _txtPin.Text = string.Empty;
            }
        }

        private static byte[] SolicitarPinEnDialogoWindows(X509Certificate2 cert, int? intentosRestantes)
        {
            string dni, titularUi;
            ExtraerDniYNombre(cert.Subject, out dni, out titularUi);
            if (string.IsNullOrEmpty(titularUi)) titularUi = "Titular DNIe";

            ConectorLog.Write("pin_dialog_open dni=" + (dni ?? ""));
            var swDlg = Stopwatch.StartNew();

            byte[] pinResult = ConectorMainForm.InvokeOnUiThread(delegate
            {
                using (var dlg = new PinFirmaDialog(titularUi, dni, intentosRestantes))
                {
                    DialogResult result = dlg.ShowDialog();
                    ConectorLog.Write("pin_dialog_done ms=" + swDlg.ElapsedMilliseconds + " result=" + result);
                    try
                    {
                        if (result != DialogResult.OK)
                        {
                            throw new AppBridgeException(400, "FIRMA_CANCELADA_USUARIO", "Firma cancelada por el usuario.");
                        }

                        char[] chars = (dlg.PinTexto ?? "").ToCharArray();
                        try
                        {
                            if (chars.Length == 0)
                            {
                                throw new AppBridgeException(400, "FIRMA_CANCELADA_USUARIO", "Firma cancelada por el usuario.");
                            }
                            if (chars.Length < 4 || chars.Length > 12)
                            {
                                throw new AppBridgeException(400, "PIN_LONGITUD_INVALIDA", "El PIN debe tener entre 4 y 12 caracteres.");
                            }
                            for (int k = 0; k < chars.Length; k++)
                            {
                                if (chars[k] < 0x20 || chars[k] > 0x7E)
                                {
                                    throw new AppBridgeException(400, "PIN_CARACTERES_INVALIDOS", "El PIN contiene caracteres no permitidos.");
                                }
                            }
                            return Encoding.ASCII.GetBytes(chars);
                        }
                        finally
                        {
                            Array.Clear(chars, 0, chars.Length);
                        }
                    }
                    finally
                    {
                        dlg.ClearPin();
                    }
                }
            });

            return pinResult;
        }
    }

    internal static class SigdNative
    {
        [StructLayout(LayoutKind.Sequential)]
        public struct SCARD_READERSTATE
        {
            public IntPtr szReader;
            public IntPtr pvUserData;
            public uint dwCurrentState;
            public uint dwEventState;
            public uint cbAtr;
            [MarshalAs(UnmanagedType.ByValArray, SizeConst = 36)]
            public byte[] rgbAtr;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct SCARD_IO_REQUEST
        {
            public uint dwProtocol;
            public uint cbPciLength;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct CREDUI_INFO
        {
            public int cbSize;
            public IntPtr hwndParent;
            public string pszMessageText;
            public string pszCaptionText;
            public IntPtr hbmBanner;
        }

        [DllImport("winscard.dll")] public static extern uint SCardEstablishContext(uint dwScope, IntPtr r1, IntPtr r2, out IntPtr phContext);
        [DllImport("winscard.dll", CharSet = CharSet.Unicode)] public static extern uint SCardListReadersW(IntPtr hContext, string mszGroups, [Out] char[] mszReaders, ref uint pcchReaders);
        [DllImport("winscard.dll", CharSet = CharSet.Unicode)] public static extern uint SCardGetStatusChangeW(IntPtr hContext, uint dwTimeout, ref SCARD_READERSTATE rgReaderStates, uint cReaders);
        [DllImport("winscard.dll", CharSet = CharSet.Unicode)] public static extern uint SCardConnectW(IntPtr hContext, string szReader, uint dwShareMode, uint dwPreferredProtocols, out IntPtr phCard, out uint pdwActiveProtocol);
        [DllImport("winscard.dll")] public static extern uint SCardDisconnect(IntPtr hCard, uint dwDisposition);
        [DllImport("winscard.dll")] public static extern uint SCardBeginTransaction(IntPtr hCard);
        [DllImport("winscard.dll")] public static extern uint SCardEndTransaction(IntPtr hCard, uint dwDisposition);
        [DllImport("winscard.dll")] public static extern uint SCardTransmit(IntPtr hCard, ref SCARD_IO_REQUEST pioSendPci, byte[] pbSendBuffer, int cbSendLength, IntPtr pioRecvPci, byte[] pbRecvBuffer, ref int pcbRecvLength);
        [DllImport("winscard.dll")] public static extern uint SCardReleaseContext(IntPtr hContext);

        [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] public static extern IntPtr GetThreadDesktop(uint dwThreadId);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetUserObjectInformationW(IntPtr hObj, int nIndex, StringBuilder pvInfo, uint nLength, out uint lpnLengthNeeded);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
        [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
        [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int dwProcessId);
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        public static string GetCurrentDesktopName()
        {
            try
            {
                IntPtr hDesk = GetThreadDesktop(GetCurrentThreadId());
                if (hDesk == IntPtr.Zero) return "desconocido";
                var sb = new StringBuilder(256);
                uint needed;
                if (GetUserObjectInformationW(hDesk, 2, sb, 256, out needed) && sb.Length > 0)
                {
                    return sb.ToString();
                }
            }
            catch { }
            return "desconocido";
        }

        [DllImport("credui.dll", CharSet = CharSet.Unicode)]
        public static extern uint CredUIPromptForWindowsCredentials(
            ref CREDUI_INFO pUiInfo, uint dwAuthError, ref uint pulAuthPackage,
            IntPtr pvInAuthBuffer, uint ulInAuthBufferSize,
            out IntPtr ppvOutAuthBuffer, out uint pulOutAuthBufferSize,
            ref bool pfSave, uint dwFlags);

        [DllImport("credui.dll", CharSet = CharSet.Unicode)]
        public static extern bool CredPackAuthenticationBuffer(
            uint dwFlags, string pszUserName, string pszPassword,
            IntPtr pPackedCredentials, ref uint pcbPackedCredentials);

        [DllImport("credui.dll", CharSet = CharSet.Unicode)]
        public static extern bool CredUnPackAuthenticationBuffer(
            uint dwFlags, IntPtr pAuthBuffer, uint cbAuthBuffer,
            [Out] char[] pszUserName, ref uint pcchMaxUserName,
            [Out] char[] pszDomainName, ref uint pcchMaxDomainName,
            [Out] char[] pszPassword, ref uint pcchMaxPassword);

        [DllImport("ole32.dll")]
        public static extern void CoTaskMemFree(IntPtr pv);

        public static void ZeroNativeBuffer(IntPtr ptr, uint len)
        {
            if (ptr == IntPtr.Zero || len == 0) return;
            var zeros = new byte[Math.Min((int)len, 4096)];
            int offset = 0;
            while (offset < (int)len)
            {
                int chunk = Math.Min(zeros.Length, (int)len - offset);
                Marshal.Copy(zeros, 0, IntPtr.Add(ptr, offset), chunk);
                offset += chunk;
            }
        }

        public static uint ConnectSharedWithRetry(IntPtr hContext, string szReader, out IntPtr phCard, out uint pdwActiveProtocol)
        {
            uint rc = 0;
            phCard = IntPtr.Zero;
            pdwActiveProtocol = 0;
            for (int i = 0; i < 4; i++)
            {
                rc = SCardConnectW(hContext, szReader, 2, 3, out phCard, out pdwActiveProtocol);
                if (rc == 0) return 0;
                if (rc != 0x8010000B && rc != 0x80100068) break;
                Thread.Sleep(150);
            }
            return rc;
        }

        public static byte[] TransmitWithSw(IntPtr hCard, uint proto, byte[] apdu, out ushort sw)
        {
            return TransmitWithSw(hCard, proto, apdu, out sw, true);
        }

        public static byte[] TransmitWithSwQuiet(IntPtr hCard, uint proto, byte[] apdu, out ushort sw)
        {
            return TransmitWithSw(hCard, proto, apdu, out sw, false);
        }

        public static byte[] TransmitWithSw(IntPtr hCard, uint proto, byte[] apdu, out ushort sw, bool throwOnTransportError)
        {
            var pci = new SCARD_IO_REQUEST { dwProtocol = proto, cbPciLength = 8 };
            var recv = new byte[2048];
            int recvLen = recv.Length;
            uint rc = SCardTransmit(hCard, ref pci, apdu, apdu.Length, IntPtr.Zero, recv, ref recvLen);
            if (rc != 0)
            {
                if (throwOnTransportError) throw new Exception("SCARD_TRANSMIT_0x" + rc.ToString("X8"));
                sw = 0;
                return null;
            }
            if (recvLen < 2)
            {
                if (throwOnTransportError) throw new Exception("APDU_SHORT_RESPONSE");
                sw = 0;
                return null;
            }

            var acc = new List<byte>();
            for (int i = 0; i < recvLen - 2; i++) acc.Add(recv[i]);
            byte sw1 = recv[recvLen - 2];
            byte sw2 = recv[recvLen - 1];

            while (sw1 == 0x61)
            {
                var getResp = new byte[] { 0x00, 0xC0, 0x00, 0x00, sw2 };
                recvLen = recv.Length;
                rc = SCardTransmit(hCard, ref pci, getResp, getResp.Length, IntPtr.Zero, recv, ref recvLen);
                if (rc != 0 || recvLen < 2)
                {
                    if (throwOnTransportError) throw new Exception("SCARD_GET_RESPONSE_FAILED");
                    break;
                }
                for (int i = 0; i < recvLen - 2; i++) acc.Add(recv[i]);
                sw1 = recv[recvLen - 2];
                sw2 = recv[recvLen - 1];
            }

            sw = (ushort)((sw1 << 8) | sw2);
            return acc.ToArray();
        }

        public static bool SelectAidFlexible(IntPtr hCard, uint proto, byte[] aid)
        {
            if (aid == null || aid.Length < 5 || aid.Length > 16) return false;
            var apdu1 = new byte[5 + aid.Length];
            apdu1[0] = 0x00; apdu1[1] = 0xA4; apdu1[2] = 0x04; apdu1[3] = 0x0C; apdu1[4] = (byte)aid.Length;
            Array.Copy(aid, 0, apdu1, 5, aid.Length);
            ushort sw;
            TransmitWithSwQuiet(hCard, proto, apdu1, out sw);
            if (sw == 0x9000) return true;

            var apdu2 = new byte[6 + aid.Length];
            apdu2[0] = 0x00; apdu2[1] = 0xA4; apdu2[2] = 0x04; apdu2[3] = 0x00; apdu2[4] = (byte)aid.Length;
            Array.Copy(aid, 0, apdu2, 5, aid.Length);
            apdu2[apdu2.Length - 1] = 0x00;
            TransmitWithSwQuiet(hCard, proto, apdu2, out sw);
            return sw == 0x9000;
        }

        public static bool SelectAidPath(IntPtr hCard, uint proto, byte[][] aidPath)
        {
            if (aidPath == null || aidPath.Length == 0) return false;
            bool directOk = true;
            foreach (byte[] aid in aidPath)
            {
                if (!SelectAidFlexible(hCard, proto, aid))
                {
                    directOk = false;
                    break;
                }
            }
            if (directOk) return true;
            if (aidPath.Length == 1)
            {
                var eidPeAid = new byte[] { 0xA0, 0x00, 0x00, 0x00, 0x77, 0x03, 0x0C, 0x60, 0x00, 0x00, 0x00, 0xFE, 0x00, 0x00, 0x05, 0x00 };
                if (SelectAidFlexible(hCard, proto, eidPeAid) && SelectAidFlexible(hCard, proto, aidPath[0]))
                {
                    return true;
                }
            }
            return false;
        }

        public static byte[] ReadBinaryRaw(IntPtr hCard, uint proto, byte p1, byte p2, int maxBytes)
        {
            return ReadBinaryRaw(hCard, proto, p1, p2, maxBytes, false);
        }

        public static byte[] ReadBinaryRaw(IntPtr hCard, uint proto, byte p1, byte p2, int maxBytes, bool stopAtDerEnd)
        {
            ushort sw;
            bool selected = false;
            var selModes = new[]
            {
                new byte[] { 0x00, 0xA4, 0x02, 0x0C, 0x02, p1, p2 },
                new byte[] { 0x00, 0xA4, 0x00, 0x0C, 0x02, p1, p2 },
                new byte[] { 0x00, 0xA4, 0x02, 0x04, 0x02, p1, p2, 0x00 }
            };
            byte[] firstChunk = null;
            ushort firstSw = 0;

            foreach (byte[] selCmd in selModes)
            {
                TransmitWithSwQuiet(hCard, proto, selCmd, out sw);
                if (sw == 0x9000)
                {
                    firstChunk = TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xB0, 0x00, 0x00, 0x00 }, out firstSw);
                    if ((firstSw & 0xFF00) == 0x6C00)
                    {
                        firstChunk = TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xB0, 0x00, 0x00, (byte)(firstSw & 0xFF) }, out firstSw);
                    }
                    if (firstSw == 0x9000 || firstSw == 0x6282)
                    {
                        selected = true;
                        break;
                    }
                }
            }
            if (!selected || firstChunk == null) return null;

            var acc = new List<byte>(firstChunk);
            if (stopAtDerEnd && acc.Count >= 4 && acc[0] == 0x30)
            {
                int derLen = 0;
                if ((acc[1] & 0x80) == 0) derLen = 2 + acc[1];
                else if (acc[1] == 0x81) derLen = 3 + acc[2];
                else if (acc[1] == 0x82) derLen = 4 + ((acc[2] << 8) | acc[3]);
                if (derLen > 4 && derLen < maxBytes) maxBytes = derLen;
            }
            if (firstSw == 0x6282 || firstChunk.Length == 0 || acc.Count >= maxBytes)
            {
                return acc.ToArray();
            }

            int off = acc.Count;
            while (off < maxBytes)
            {
                int rem = maxBytes - off;
                byte le = rem >= 256 ? (byte)0x00 : (byte)rem;
                byte[] chunk = TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xB0, (byte)((off >> 8) & 0x7F), (byte)(off & 0xFF), le }, out sw);
                if ((sw & 0xFF00) == 0x6C00)
                {
                    chunk = TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xB0, (byte)((off >> 8) & 0x7F), (byte)(off & 0xFF), (byte)(sw & 0xFF) }, out sw);
                }
                if (chunk != null && chunk.Length > 0)
                {
                    acc.AddRange(chunk);
                    off += chunk.Length;
                }
                if (sw == 0x6282 || chunk == null || chunk.Length == 0 || sw != 0x9000) break;
            }
            return acc.ToArray();
        }

        public static byte[] ExtractDerSequence(byte[] raw)
        {
            if (raw == null || raw.Length < 4 || raw[0] != 0x30) return null;
            int totalLen = 0;
            if ((raw[1] & 0x80) == 0) totalLen = 2 + raw[1];
            else if (raw[1] == 0x81) totalLen = 3 + raw[2];
            else if (raw[1] == 0x82 && raw.Length >= 4) totalLen = 4 + ((raw[2] << 8) | raw[3]);
            else return null;
            if (totalLen <= 4 || totalLen > raw.Length) return null;
            var buf = new byte[totalLen];
            Array.Copy(raw, 0, buf, 0, totalLen);
            return buf;
        }

        public static byte[] ReadDerFile(IntPtr hCard, uint proto, byte p1, byte p2)
        {
            return ExtractDerSequence(ReadBinaryRaw(hCard, proto, p1, p2, 16384, true));
        }

        public static List<byte[]> DiscoverEfDirAids(IntPtr hCard, uint proto)
        {
            var list = new List<byte[]>();
            var seen = new HashSet<string>();
            var chunks = new List<byte[]>();
            byte[] bin = ReadBinaryRaw(hCard, proto, 0x2F, 0x00, 2048);
            if (bin != null && bin.Length > 0) chunks.Add(bin);

            ushort sw;
            TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xA4, 0x02, 0x0C, 0x02, 0x2F, 0x00 }, out sw);
            if (sw != 0x9000) TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xA4, 0x00, 0x0C, 0x02, 0x2F, 0x00 }, out sw);
            if (sw == 0x9000)
            {
                for (byte rec = 1; rec <= 8; rec++)
                {
                    byte[] r = TransmitWithSwQuiet(hCard, proto, new byte[] { 0x00, 0xB2, rec, 0x04, 0x00 }, out sw);
                    if (sw != 0x9000 || r == null || r.Length == 0) break;
                    chunks.Add(r);
                }
            }

            foreach (byte[] raw in chunks)
            {
                for (int i = 0; i + 4 < raw.Length; i++)
                {
                    if (raw[i] == 0x4F)
                    {
                        int aidLen = raw[i + 1];
                        if (aidLen >= 5 && aidLen <= 16 && i + 2 + aidLen <= raw.Length)
                        {
                            var aid = new byte[aidLen];
                            Array.Copy(raw, i + 2, aid, 0, aidLen);
                            string hex = BitConverter.ToString(aid);
                            if (seen.Add(hex)) list.Add(aid);
                            i += 1 + aidLen;
                        }
                    }
                }
            }
            return list;
        }

        public static List<byte[]> GetSigdAidList(List<byte[]> efDirAids)
        {
            var raw = new List<byte[]>
            {
                new byte[] { 0xE8, 0x28, 0xBD, 0x08, 0x0F, 0xD2, 0x50, 0x47, 0x65, 0x6E, 0x65, 0x72, 0x69, 0x63 },
                new byte[] { 0xA0, 0x00, 0x00, 0x00, 0x77, 0x03, 0x0C, 0x60, 0x00, 0x00, 0x00, 0xFE, 0x00, 0x00, 0x05, 0x00 },
                new byte[] { 0xA0, 0x00, 0x00, 0x00, 0x63, 0x50, 0x4B, 0x43, 0x53, 0x2D, 0x31, 0x35 },
                new byte[] { 0xE8, 0x28, 0xBD, 0x08, 0x0F, 0xA0, 0x00, 0x00, 0x01, 0x67, 0x45, 0x53, 0x49, 0x47, 0x4E },
                new byte[] { 0xA0, 0x00, 0x00, 0x00, 0x77, 0x01, 0x08, 0x00, 0x07, 0x00, 0x00, 0xFE, 0x00, 0x00, 0x01, 0x00 },
                new byte[] { 0xA0, 0x00, 0x00, 0x01, 0x64, 0x4C, 0x50, 0x4B, 0x49, 0x00, 0x01 }
            };
            if (efDirAids != null) raw.AddRange(efDirAids);

            var dedup = new List<byte[]>();
            var seen = new HashSet<string>();
            foreach (byte[] a in raw)
            {
                string hex = BitConverter.ToString(a);
                if (seen.Add(hex)) dedup.Add(a);
            }
            return dedup;
        }

        private static bool ParseTlv(byte[] data, int offset, out int tag, out int valStart, out int valLen, out int nextOffset)
        {
            tag = 0; valStart = 0; valLen = 0; nextOffset = offset;
            if (data == null) return false;
            while (offset < data.Length && (data[offset] == 0x00 || data[offset] == 0xFF)) offset++;
            if (offset + 2 > data.Length) { nextOffset = data.Length; return false; }

            int t = data[offset++];
            if ((t & 0x1F) == 0x1F)
            {
                if (offset >= data.Length) return false;
                t = (t << 8) | data[offset++];
            }
            if (offset >= data.Length) return false;
            int lb = data[offset++];
            int len = 0;
            if ((lb & 0x80) == 0)
            {
                len = lb;
            }
            else
            {
                int n = lb & 0x7F;
                if (n <= 0 || n > 3 || offset + n > data.Length) return false;
                for (int i = 0; i < n; i++) len = (len << 8) | data[offset++];
            }
            if (len < 0 || offset + len > data.Length) return false;
            tag = t; valStart = offset; valLen = len; nextOffset = offset + len;
            return true;
        }

        private static byte[] SliceBytes(byte[] src, int start, int len)
        {
            var res = new byte[len];
            if (len > 0) Array.Copy(src, start, res, 0, len);
            return res;
        }

        private static bool FindFidPathInTlv(byte[] data, int start, int len, out byte fidHi, out byte fidLo)
        {
            fidHi = 0; fidLo = 0;
            int pos = start;
            int end = start + len;
            while (pos < end)
            {
                int t, vs, vl, nx;
                if (!ParseTlv(data, pos, out t, out vs, out vl, out nx) || nx > end) break;
                if (t == 0x04 && vl >= 2 && vl <= 12)
                {
                    fidHi = data[vs + vl - 2];
                    fidLo = data[vs + vl - 1];
                    return true;
                }
                if (t == 0x30 || t == 0xA0 || t == 0xA1 || t == 0xA4 || t == 0xA5 || t == 0xA8)
                {
                    if (FindFidPathInTlv(data, vs, vl, out fidHi, out fidLo)) return true;
                }
                pos = nx;
            }
            return false;
        }

        private static byte FindSha256AlgRefInTokenInfo(byte[] tokenInfo)
        {
            if (tokenInfo == null || tokenInfo.Length < 10) return 0x42;
            byte[] oidSha256 = { 0x06, 0x09, 0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x01, 0x0B };
            int tRoot, rVs, rVl, rNx;
            if (!ParseTlv(tokenInfo, 0, out tRoot, out rVs, out rVl, out rNx) || tRoot != 0x30) return 0x42;
            int p = rVs;
            int rEnd = rVs + rVl;
            while (p < rEnd)
            {
                int t, vs, vl, nx;
                if (!ParseTlv(tokenInfo, p, out t, out vs, out vl, out nx) || nx > rEnd) break;
                if (t == 0xA2)
                {
                    int ap = vs; int aEnd = vs + vl;
                    while (ap < aEnd)
                    {
                        int at, avs, avl, anx;
                        if (!ParseTlv(tokenInfo, ap, out at, out avs, out avl, out anx) || anx > aEnd) break;
                        if (at == 0x30)
                        {
                            bool hasSha256 = false;
                            for (int k = avs; k + oidSha256.Length <= avs + avl; k++)
                            {
                                bool m = true;
                                for (int j = 0; j < oidSha256.Length; j++)
                                {
                                    if (tokenInfo[k + j] != oidSha256[j]) { m = false; break; }
                                }
                                if (m) { hasSha256 = true; break; }
                            }
                            if (hasSha256)
                            {
                                int ft, fvs, fvl, fnx;
                                if (ParseTlv(tokenInfo, avs, out ft, out fvs, out fvl, out fnx) && ft == 0x02 && fvl >= 1)
                                {
                                    return tokenInfo[fvs + fvl - 1];
                                }
                            }
                        }
                        ap = anx;
                    }
                }
                p = nx;
            }
            return 0x42;
        }

        public sealed class SigdCardSlot
        {
            public byte[][] AidPath;
            public byte EfHi;
            public byte EfLo;
            public byte KeyRef;
            public byte LocalKeyRef;
            public byte PinRef;
            public byte AlgRef;
            public byte[] DerBytes;
        }

        public sealed class SigdCardDiscovery
        {
            public List<SigdCardSlot> Slots = new List<SigdCardSlot>();
            public List<byte[]> CaDers = new List<byte[]>();
        }

        private static void TryReadClassicInCurrentDf(IntPtr hCard, uint proto, byte[][] aidPath, List<SigdCardSlot> slotsOut, List<byte[]> caOut)
        {
            var slotDefs = new[]
            {
                new byte[] { 0x00, 0x1D, 0x01, 0x81, 0x81, 0x42 },
                new byte[] { 0x00, 0x1C, 0x02, 0x82, 0x82, 0x42 },
                new byte[] { 0xB0, 0x01, 0x01, 0x81, 0x81, 0x42 },
                new byte[] { 0xB0, 0x02, 0x02, 0x82, 0x82, 0x42 },
                new byte[] { 0x11, 0x01, 0x01, 0x81, 0x81, 0x42 },
                new byte[] { 0x11, 0x02, 0x02, 0x82, 0x82, 0x42 }
            };
            int before = slotsOut.Count;
            foreach (byte[] sd in slotDefs)
            {
                byte[] der = ReadDerFile(hCard, proto, sd[0], sd[1]);
                if (der != null)
                {
                    slotsOut.Add(new SigdCardSlot
                    {
                        AidPath = aidPath, EfHi = sd[0], EfLo = sd[1],
                        KeyRef = sd[2], LocalKeyRef = sd[3], PinRef = sd[4], AlgRef = sd[5],
                        DerBytes = der
                    });
                }
            }
            if (slotsOut.Count > before)
            {
                foreach (byte[] caEf in new[] { new byte[] { 0x00, 0x18 }, new byte[] { 0x00, 0x19 }, new byte[] { 0x00, 0x1A } })
                {
                    byte[] caDer = ReadDerFile(hCard, proto, caEf[0], caEf[1]);
                    if (caDer != null) caOut.Add(caDer);
                }
            }
        }

        private static void DiscoverPkcs15InCurrentDf(IntPtr hCard, uint proto, byte[][] aidPath, List<SigdCardSlot> slotsOut, List<byte[]> caOut)
        {
            byte[] odf = ReadBinaryRaw(hCard, proto, 0x50, 0x31, 1024);
            if (odf == null || odf.Length < 4) return;

            var prkFids = new List<byte[]>();
            var cdfFids = new List<byte[]>();
            var trustedFids = new List<byte[]>();
            var aodfFids = new List<byte[]>();
            int oPos = 0;
            while (oPos < odf.Length)
            {
                int t, vs, vl, nx;
                if (!ParseTlv(odf, oPos, out t, out vs, out vl, out nx)) break;
                byte fHi, fLo;
                if (FindFidPathInTlv(odf, vs, vl, out fHi, out fLo))
                {
                    if (t == 0xA0) prkFids.Add(new[] { fHi, fLo });
                    else if (t == 0xA4) cdfFids.Add(new[] { fHi, fLo });
                    else if (t == 0xA5) trustedFids.Add(new[] { fHi, fLo });
                    else if (t == 0xA8) aodfFids.Add(new[] { fHi, fLo });
                }
                oPos = nx;
            }
            if (cdfFids.Count == 0) return;

            byte[] tokenInfo = ReadBinaryRaw(hCard, proto, 0x50, 0x32, 4096);
            byte sha256AlgRef = FindSha256AlgRefInTokenInfo(tokenInfo);

            var pinByAuthId = new Dictionary<string, byte>();
            byte defaultPinRef = 0x81;
            bool hasDefaultPin = false;

            foreach (byte[] af in aodfFids)
            {
                byte[] aodf = ReadBinaryRaw(hCard, proto, af[0], af[1], 4096);
                if (aodf == null || aodf.Length < 4) continue;
                int p = 0;
                while (p < aodf.Length)
                {
                    int t, vs, vl, nx;
                    if (!ParseTlv(aodf, p, out t, out vs, out vl, out nx)) break;
                    if (t == 0x30)
                    {
                        string authHex = "";
                        byte pinRef = 0;
                        bool foundPinRef = false;
                        bool isPuk = false;
                        int cp = vs; int cEnd = vs + vl;
                        int seqIdx = 0;
                        while (cp < cEnd)
                        {
                            int ct, cvs, cvl, cnx;
                            if (!ParseTlv(aodf, cp, out ct, out cvs, out cvl, out cnx) || cnx > cEnd) break;
                            if (ct == 0x30)
                            {
                                seqIdx++;
                                int ip = cvs; int iEnd = cvs + cvl;
                                while (ip < iEnd)
                                {
                                    int it, ivs, ivl, inx;
                                    if (!ParseTlv(aodf, ip, out it, out ivs, out ivl, out inx) || inx > iEnd) break;
                                    if (seqIdx == 1 && it == 0x0C && ivl > 0)
                                    {
                                        string lbl = Encoding.UTF8.GetString(aodf, ivs, ivl).ToUpperInvariant();
                                        if (lbl.Contains("PUC") || lbl.Contains("PUK") || lbl.Contains("ADMIN")) isPuk = true;
                                    }
                                    if (seqIdx == 2 && it == 0x04 && ivl > 0 && authHex.Length == 0)
                                    {
                                        authHex = BitConverter.ToString(SliceBytes(aodf, ivs, ivl));
                                    }
                                    ip = inx;
                                }
                            }
                            else if (ct == 0xA1)
                            {
                                int pt, pvs, pvl, pnx;
                                if (ParseTlv(aodf, cvs, out pt, out pvs, out pvl, out pnx) && pt == 0x30)
                                {
                                    int ap = pvs; int aEnd = pvs + pvl;
                                    while (ap < aEnd)
                                    {
                                        int at, avs, avl, anx;
                                        if (!ParseTlv(aodf, ap, out at, out avs, out avl, out anx) || anx > aEnd) break;
                                        if (at == 0x80 && avl >= 1) { pinRef = aodf[avs + avl - 1]; foundPinRef = true; }
                                        ap = anx;
                                    }
                                }
                            }
                            cp = cnx;
                        }
                        if (foundPinRef && authHex.Length > 0 && !pinByAuthId.ContainsKey(authHex)) pinByAuthId[authHex] = pinRef;
                        if (foundPinRef && !isPuk && !hasDefaultPin) { defaultPinRef = pinRef; hasDefaultPin = true; }
                    }
                    p = nx;
                }
            }

            var keyRefById = new Dictionary<string, byte>();
            var pinById = new Dictionary<string, byte>();
            foreach (byte[] pf in prkFids)
            {
                byte[] prk = ReadBinaryRaw(hCard, proto, pf[0], pf[1], 4096);
                if (prk == null || prk.Length < 4) continue;
                int p = 0;
                while (p < prk.Length)
                {
                    int t, vs, vl, nx;
                    if (!ParseTlv(prk, p, out t, out vs, out vl, out nx)) break;
                    if (t == 0x30)
                    {
                        string idHex = "";
                        string authHex = "";
                        byte rawKr = 0x01;
                        int cp = vs; int cEnd = vs + vl;
                        int seqIdx = 0;
                        while (cp < cEnd)
                        {
                            int ct, cvs, cvl, cnx;
                            if (!ParseTlv(prk, cp, out ct, out cvs, out cvl, out cnx) || cnx > cEnd) break;
                            if (ct == 0x30)
                            {
                                seqIdx++;
                                int ip = cvs; int iEnd = cvs + cvl;
                                while (ip < iEnd)
                                {
                                    int it, ivs, ivl, inx;
                                    if (!ParseTlv(prk, ip, out it, out ivs, out ivl, out inx) || inx > iEnd) break;
                                    if (seqIdx == 1 && it == 0x04 && ivl > 0) authHex = BitConverter.ToString(SliceBytes(prk, ivs, ivl));
                                    if (seqIdx == 2 && it == 0x04 && ivl > 0 && idHex.Length == 0) idHex = BitConverter.ToString(SliceBytes(prk, ivs, ivl));
                                    if (seqIdx == 2 && it == 0x02 && ivl >= 1) rawKr = prk[ivs + ivl - 1];
                                    ip = inx;
                                }
                            }
                            cp = cnx;
                        }
                        if (idHex.Length > 0)
                        {
                            keyRefById[idHex] = rawKr;
                            if (authHex.Length > 0 && pinByAuthId.ContainsKey(authHex)) pinById[idHex] = pinByAuthId[authHex];
                            else if (hasDefaultPin) pinById[idHex] = defaultPinRef;
                        }
                    }
                    p = nx;
                }
            }

            foreach (byte[] cf in cdfFids)
            {
                byte[] cdf = ReadBinaryRaw(hCard, proto, cf[0], cf[1], 4096);
                if (cdf == null || cdf.Length < 4) continue;
                int p = 0;
                while (p < cdf.Length)
                {
                    int t, vs, vl, nx;
                    if (!ParseTlv(cdf, p, out t, out vs, out vl, out nx)) break;
                    if (t == 0x30)
                    {
                        string idHex = "";
                        byte efHi = 0, efLo = 0;
                        bool hasPath = false;
                        int cp = vs; int cEnd = vs + vl;
                        int seqIdx = 0;
                        while (cp < cEnd)
                        {
                            int ct, cvs, cvl, cnx;
                            if (!ParseTlv(cdf, cp, out ct, out cvs, out cvl, out cnx) || cnx > cEnd) break;
                            if (ct == 0x30)
                            {
                                seqIdx++;
                                if (seqIdx == 2)
                                {
                                    int ip = cvs; int iEnd = cvs + cvl;
                                    while (ip < iEnd)
                                    {
                                        int it, ivs, ivl, inx;
                                        if (!ParseTlv(cdf, ip, out it, out ivs, out ivl, out inx) || inx > iEnd) break;
                                        if (it == 0x04 && ivl > 0 && idHex.Length == 0)
                                        {
                                            idHex = BitConverter.ToString(SliceBytes(cdf, ivs, ivl));
                                            break;
                                        }
                                        ip = inx;
                                    }
                                }
                            }
                            else if (ct == 0xA1)
                            {
                                hasPath = FindFidPathInTlv(cdf, cvs, cvl, out efHi, out efLo);
                            }
                            cp = cnx;
                        }
                        if (hasPath)
                        {
                            byte[] der = ReadDerFile(hCard, proto, efHi, efLo);
                            if (der != null)
                            {
                                byte rawKr = idHex.Length > 0 && keyRefById.ContainsKey(idHex) ? keyRefById[idHex] : (byte)0x01;
                                byte kPrimary = (byte)(rawKr & 0x7F);
                                if (kPrimary == 0) kPrimary = rawKr;
                                byte kLocal = (byte)(0x80 | kPrimary);
                                byte pRef = idHex.Length > 0 && pinById.ContainsKey(idHex) ? pinById[idHex] : defaultPinRef;
                                slotsOut.Add(new SigdCardSlot
                                {
                                    AidPath = aidPath, EfHi = efHi, EfLo = efLo,
                                    KeyRef = kPrimary, LocalKeyRef = kLocal, PinRef = pRef, AlgRef = sha256AlgRef,
                                    DerBytes = der
                                });
                            }
                        }
                    }
                    p = nx;
                }
            }

            foreach (byte[] tf in trustedFids)
            {
                byte[] tcdf = ReadBinaryRaw(hCard, proto, tf[0], tf[1], 4096);
                if (tcdf == null || tcdf.Length < 4) continue;
                int p = 0;
                while (p < tcdf.Length)
                {
                    int t, vs, vl, nx;
                    if (!ParseTlv(tcdf, p, out t, out vs, out vl, out nx)) break;
                    if (t == 0x30)
                    {
                        byte efHi, efLo;
                        if (FindFidPathInTlv(tcdf, vs, vl, out efHi, out efLo))
                        {
                            byte[] caDer = ReadDerFile(hCard, proto, efHi, efLo);
                            if (caDer != null) caOut.Add(caDer);
                        }
                    }
                    p = nx;
                }
            }
        }

        public static SigdCardDiscovery DiscoverCardCertificates(IntPtr hCard, uint proto, List<byte[]> aidCandidates)
        {
            var disc = new SigdCardDiscovery();
            if (aidCandidates == null) return disc;

            foreach (byte[] rootAid in aidCandidates)
            {
                if (!SelectAidFlexible(hCard, proto, rootAid)) continue;
                var rootPath = new[] { rootAid };

                TryReadClassicInCurrentDf(hCard, proto, rootPath, disc.Slots, disc.CaDers);
                if (disc.Slots.Count > 0) return disc;

                if (SelectAidFlexible(hCard, proto, rootAid))
                {
                    DiscoverPkcs15InCurrentDf(hCard, proto, rootPath, disc.Slots, disc.CaDers);
                    if (disc.Slots.Count > 0) return disc;
                }

                if (!SelectAidFlexible(hCard, proto, rootAid)) continue;
                List<byte[]> nestedAids = DiscoverEfDirAids(hCard, proto);
                foreach (byte[] childAid in nestedAids)
                {
                    var nestedPath = new[] { rootAid, childAid };
                    if (!SelectAidPath(hCard, proto, nestedPath)) continue;
                    TryReadClassicInCurrentDf(hCard, proto, nestedPath, disc.Slots, disc.CaDers);
                    if (disc.Slots.Count > 0) return disc;
                    if (SelectAidPath(hCard, proto, nestedPath))
                    {
                        DiscoverPkcs15InCurrentDf(hCard, proto, nestedPath, disc.Slots, disc.CaDers);
                        if (disc.Slots.Count > 0) return disc;
                    }
                }
            }
            return disc;
        }
    }
}
