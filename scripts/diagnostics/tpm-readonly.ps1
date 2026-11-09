# Read-only TPM inventory. No keys, PCR values, NV contents or authorization are read.
# Native calls can submit ONLY TPM2_GetCapability (0x17A), without authorization sessions.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class AtaraReadOnlyTbs {
 [StructLayout(LayoutKind.Sequential)] public struct ContextParams { public uint version; public uint flags; }
 [StructLayout(LayoutKind.Sequential)] public struct DeviceInfo { public uint version; public uint tpmVersion; public uint interfaceType; public uint revision; }
 [DllImport("tbs.dll")] private static extern uint Tbsi_GetDeviceInfo(uint size, ref DeviceInfo info);
 [DllImport("tbs.dll")] private static extern uint Tbsi_Context_Create(ref ContextParams p, out IntPtr context);
 [DllImport("tbs.dll")] private static extern uint Tbsip_Context_Close(IntPtr context);
 [DllImport("tbs.dll")] private static extern uint Tbsip_Submit_Command(IntPtr context, uint locality, uint priority, byte[] input, uint length, byte[] output, ref uint outputLength);
 public static DeviceInfo Info(out uint result) { var i=new DeviceInfo();i.version=2;result=Tbsi_GetDeviceInfo(16,ref i);return i; }
 private static void U32(byte[] b,int p,uint v) { b[p]=(byte)(v>>24);b[p+1]=(byte)(v>>16);b[p+2]=(byte)(v>>8);b[p+3]=(byte)v; }
 public static byte[] Capability(uint capability,uint property,uint count,out uint result) {
  if (!((capability==6 && (property==0x100 || property==0x200)) || (capability==2 && property==0))) throw new InvalidOperationException("READ_ONLY_CAPABILITY_NOT_ALLOWED");
  if (count==0 || count>128) throw new InvalidOperationException("INVALID_COUNT");
  IntPtr context;var p=new ContextParams {version=2,flags=4};result=Tbsi_Context_Create(ref p,out context);if(result!=0)return new byte[0];
  try {var cmd=new byte[22];cmd[0]=0x80;cmd[1]=0x01;U32(cmd,2,22);U32(cmd,6,0x17A);U32(cmd,10,capability);U32(cmd,14,property);U32(cmd,18,count);
   var output=new byte[65536];uint length=(uint)output.Length;result=Tbsip_Submit_Command(context,0,100,cmd,(uint)cmd.Length,output,ref length);
   if(result!=0)return new byte[0];Array.Resize(ref output,(int)length);return output;
  } finally {Tbsip_Context_Close(context);}
 }
}
"@
[uint32]$rc=0
$info=[AtaraReadOnlyTbs]::Info([ref]$rc)
$result=[ordered]@{ mode='READ_ONLY'; deviceInfoResult=('0x{0:X8}' -f $rc); tpmVersion=$info.tpmVersion; physicalPresence='not-attested'; capabilities=@(); qualified=$false; hardwareWrites=0 }
function Read-U32([byte[]]$b,[int]$p) { return [uint32](([uint64]$b[$p]*16777216)+([uint64]$b[$p+1]*65536)+([uint64]$b[$p+2]*256)+$b[$p+3]) }
foreach($q in @(@{cap=6;prop=0x100;label='fixed-properties'},@{cap=6;prop=0x200;label='variable-properties'},@{cap=2;prop=0;label='commands'})) {
 [uint32]$status=0
 $bytes=[AtaraReadOnlyTbs]::Capability($q.cap,$q.prop,128,[ref]$status)
 $entry=[ordered]@{ query=$q.label; tbsResult=('0x{0:X8}' -f $status) }
 if($status -eq 0 -and $bytes.Length -ge 10) {
  $entry.tpmResult=('0x{0:X8}' -f (Read-U32 $bytes 6))
  if((Read-U32 $bytes 6) -eq 0 -and $bytes.Length -ge 19) {
   $entry.moreData=($bytes[10] -ne 0);$n=Read-U32 $bytes 15;$entry.count=$n
   $values=@();for($i=0;$i -lt $n;$i++) {
    if($q.cap -eq 6) { $p=19+8*$i;if($p+8 -gt $bytes.Length){throw 'INVALID_TPM_RESPONSE'};$id=Read-U32 $bytes $p
     # Public capacity/rate/version properties only; omit identifying serial/vendor-string fields.
     if($id -in @(0x100,0x101,0x102,0x103,0x104,0x105,0x106,0x10C,0x10D,0x116,0x117,0x118,0x11A,0x11B,0x11C,0x11D,0x12C,0x20A,0x20B,0x212)) { $values+=@{property=('0x{0:X8}' -f $id);value=(Read-U32 $bytes ($p+4))} }
    } else { $p=19+4*$i;if($p+4 -gt $bytes.Length){throw 'INVALID_TPM_RESPONSE'};$code=(Read-U32 $bytes $p) -band 0xFFFF
     if($code -in @(0x122,0x12A,0x12E,0x134,0x169,0x17A)){$values+=@{command=('0x{0:X4}' -f $code)}}
    }
   };$entry.publicValues=$values
  }
 }
 $result.capabilities+=@($entry)
}
$result | ConvertTo-Json -Depth 8
