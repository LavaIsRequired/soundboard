# Reads the Windows audio endpoints, and changes the default one.
#   -Action list
#   -Action set -Ids "<console>|<multimedia>|<communications>"   (a blank entry is left alone)
param([ValidateSet('list','set')][string]$Action = 'list', [string]$Ids = '')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential)] public struct PropKey { public Guid fmt; public int pid; }
[StructLayout(LayoutKind.Explicit, Size = 24)] public struct PropVar { [FieldOffset(0)] public short vt; [FieldOffset(8)] public IntPtr ptr; }

[ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPropertyStore { int GetCount(out int n); int GetAt(int i, out PropKey k); [PreserveSig] int GetValue(ref PropKey k, out PropVar v); }
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); int OpenPropertyStore(int mode, out IPropertyStore s); int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); }
[ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceCollection { int GetCount(out int n); int Item(int i, out IMMDevice d); }
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int EnumAudioEndpoints(int flow, int mask, out IMMDeviceCollection c); [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice d); }
[ComImport, Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPolicyConfig { int a(); int b(); int c(); int d(); int e(); int f(); int g(); int h(); int i(); int j(); [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator {}
[ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")] class PolicyClient {}

public class Endpoint { public string id; public string name; public string flow; public List<int> roles = new List<int>(); }
public static class AudioDevices {
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PropVar v);
  static string Name(IMMDevice d) {
    IPropertyStore s; d.OpenPropertyStore(0, out s);
    var k = new PropKey { fmt = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
    PropVar v; if (s.GetValue(ref k, out v) != 0) return "";
    var n = v.vt == 31 ? Marshal.PtrToStringUni(v.ptr) : ""; PropVariantClear(ref v); return n;
  }
  public static List<Endpoint> List() {
    var en = (IMMDeviceEnumerator)(object)new Enumerator(); var r = new List<Endpoint>();
    for (int flow = 0; flow < 2; flow++) {
      var def = new string[3];
      for (int role = 0; role < 3; role++) { IMMDevice dd; if (en.GetDefaultAudioEndpoint(flow, role, out dd) == 0 && dd != null) dd.GetId(out def[role]); }
      IMMDeviceCollection c; en.EnumAudioEndpoints(flow, 1, out c); int n; c.GetCount(out n);
      for (int i = 0; i < n; i++) { IMMDevice d; c.Item(i, out d); string id; d.GetId(out id); var e = new Endpoint { id = id, name = Name(d), flow = flow == 0 ? "output" : "input" }; for (int role = 0; role < 3; role++) if (def[role] == id) e.roles.Add(role); r.Add(e); }
    }
    return r;
  }
  public static void SetDefaults(string[] ids) {
    var p = (IPolicyConfig)(object)new PolicyClient();
    for (int role = 0; role < 3 && role < ids.Length; role++) { if (ids[role] == "") continue; int hr = p.SetDefaultEndpoint(ids[role], role); if (hr != 0) Marshal.ThrowExceptionForHR(hr); }
  }
}
'@
if ($Action -eq 'set') { [AudioDevices]::SetDefaults($Ids.Split('|')) }
ConvertTo-Json -Compress -InputObject @([AudioDevices]::List())
