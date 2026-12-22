# Petit serveur de fichiers statiques, sans rien a installer. N'ecoute que sur cet ordinateur (127.0.0.1) :
# personne n'y entre du dehors, sauf par le tunnel que lance partager.bat.
param([int]$Port = 5173, [switch]$Ouvrir)
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
public static class ServeurForet {
  static readonly Dictionary<string, string> Types = new Dictionary<string, string> {
    { ".html", "text/html; charset=utf-8" }, { ".js", "text/javascript; charset=utf-8" }, { ".css", "text/css; charset=utf-8" },
    { ".json", "application/json; charset=utf-8" }, { ".svg", "image/svg+xml" }, { ".png", "image/png" }, { ".jpg", "image/jpeg" } };
  static string racine;
  public static TcpListener Lancer(string dossier, int port) {
    racine = Path.GetFullPath(dossier).TrimEnd('\\') + "\\";
    var l = new TcpListener(IPAddress.Loopback, port);
    l.Start(64);
    var t = new Thread(() => { try { while (true) { var c = l.AcceptTcpClient(); var f = new Thread(() => Servir(c)); f.IsBackground = true; f.Start(); } } catch { } });
    t.IsBackground = true; t.Start();
    return l;
  }
  static void Servir(TcpClient c) {
    using (c) try {
      c.ReceiveTimeout = 15000; c.SendTimeout = 60000;
      var s = c.GetStream();
      // L'en-tete seulement, 16 Ko au plus.
      var b = new MemoryStream(); int o;
      while ((o = s.ReadByte()) >= 0) {
        b.WriteByte((byte)o);
        if (b.Length > 16384) return;
        if (o == 10 && b.Length > 3) { var g = b.GetBuffer(); int n = (int)b.Length; if (g[n - 2] == 13 && g[n - 3] == 10) break; }
      }
      if (b.Length == 0) return;
      var lignes = Encoding.ASCII.GetString(b.ToArray()).Split(new[] { "\r\n" }, StringSplitOptions.None);
      var q = lignes[0].Split(' ');
      bool gzip = false, ici = false;
      foreach (var l in lignes) {
        var m = l.ToLowerInvariant();
        if (m.StartsWith("accept-encoding:") && m.Contains("gzip")) gzip = true;
        if (m.StartsWith("host:")) { var h = m.Substring(5).Trim(); ici = h.StartsWith("localhost") || h.StartsWith("127.0.0.1"); }
      }
      if (q.Length < 2 || (q[0] != "GET" && q[0] != "HEAD")) { Repondre(s, "405 Method Not Allowed", "text/plain", new byte[0], false, false); return; }
      var rel = Uri.UnescapeDataString(q[1].Split('?')[0]).TrimStart('/');
      if (rel == "") rel = "index.html";
      string type = null, f = null;
      try { f = Path.GetFullPath(Path.Combine(racine, rel)); Types.TryGetValue(Path.GetExtension(f).ToLowerInvariant(), out type); } catch { }
      // Rien hors du dossier, seulement les types connus ; le banc d'essai reste a la maison.
      bool outils = f != null && f.StartsWith(racine + "outils\\", StringComparison.OrdinalIgnoreCase);
      if (type == null || !f.StartsWith(racine, StringComparison.OrdinalIgnoreCase) || !File.Exists(f) || (outils && !ici)) { Repondre(s, "404 Not Found", "text/plain", Encoding.ASCII.GetBytes("404"), false, q[0] == "HEAD"); return; }
      // Par le tunnel, bride, le SDK vient de chez Douar : meme fichier (0.9.2), trois quarts du poids de la page.
      if (!ici && rel == "vendor/douar-0.9.2.js") {
        var v = Encoding.ASCII.GetBytes("HTTP/1.1 302 Found\r\nLocation: https://douar.parcelx.fr/sdk/douar.js\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        s.Write(v, 0, v.Length); return;
      }
      var corps = File.ReadAllBytes(f);
      bool serrer = gzip && !type.StartsWith("image/p") && !type.StartsWith("image/j") && corps.Length > 800;
      if (serrer) { var z = new MemoryStream(); using (var k = new GZipStream(z, CompressionLevel.Optimal, true)) k.Write(corps, 0, corps.Length); corps = z.ToArray(); }
      Repondre(s, "200 OK", type, corps, serrer, q[0] == "HEAD");
    } catch { }
  }
  static void Repondre(NetworkStream s, string etat, string type, byte[] corps, bool gzip, bool tete) {
    var e = "HTTP/1.1 " + etat + "\r\nContent-Type: " + type + "\r\nContent-Length: " + corps.Length + "\r\nCache-Control: no-cache\r\nVary: Accept-Encoding\r\nX-Content-Type-Options: nosniff\r\n" + (gzip ? "Content-Encoding: gzip\r\n" : "") + "Connection: close\r\n\r\n";
    var o = Encoding.ASCII.GetBytes(e);
    s.Write(o, 0, o.Length);
    if (!tete) s.Write(corps, 0, corps.Length);
    s.Flush();
  }
}
'@
$ecoute = [ServeurForet]::Lancer($PSScriptRoot, $Port)
Write-Host "Sous la foret : http://localhost:$Port/   (Ctrl+C pour arreter)"
if ($Ouvrir) { Start-Process "http://localhost:$Port/" }
try { while ($true) { Start-Sleep -Seconds 3600 } } finally { $ecoute.Stop() }
