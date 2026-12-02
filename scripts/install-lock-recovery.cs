using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

// No PID lookup or process termination. The existing writer's kernel handle
// and the exact same per-user launcher namespace independently fence recovery.
public sealed class KitsnodeInstallLockRecovery : IDisposable {
 [StructLayout(LayoutKind.Sequential)] struct FILETIME {public uint Low,High;}
 [StructLayout(LayoutKind.Sequential)] struct INFO {public uint Attributes;public FILETIME Creation,Access,Write;public uint Volume,SizeHigh,SizeLow,Links,IndexHigh,IndexLow;}
 [StructLayout(LayoutKind.Sequential)] struct DISPOSITION {[MarshalAs(UnmanagedType.U1)] public bool DeleteFile;}
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern SafeFileHandle CreateFile(string filename,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetFileInformationByHandle(SafeFileHandle handle,out INFO info);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetFileInformationByHandle(SafeFileHandle handle,int kind,ref DISPOSITION value,uint size);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes,string name);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
 SafeFileHandle handle;FileStream stream;Mutex mutex;IntPtr job;bool held,removed;
 public KitsnodeInstallLockRecovery(string filename,string identity){
  if(!Path.IsPathFullyQualified(filename)||String.IsNullOrEmpty(identity)||identity.Length>80)throw new ArgumentException("invalid_recovery_identity");
  try{
   mutex=new Mutex(false,"Global\\KitsnodeAdminLaunch-"+identity);
   try{held=mutex.WaitOne(0);}catch(AbandonedMutexException){held=true;}
   if(!held)throw new InvalidOperationException("launcher_fence_busy");
   job=CreateJobObject(IntPtr.Zero,"Global\\KitsnodeAdminJob-"+identity);int error=Marshal.GetLastWin32Error();
   if(job==IntPtr.Zero||error==183)throw new InvalidOperationException("launcher_job_unconfirmed");
   // DELETE is obtained now with no sharing. Even a DELETE-sharing reader
   // must be absent, so removal cannot leave an external delete-pending handle.
   // OPEN_REPARSE_POINT ensures a swapped link is inspected, never followed.
   handle=CreateFile(filename,0x80000000u|0x10000u,0,IntPtr.Zero,3,0x00200000,IntPtr.Zero);
   if(handle.IsInvalid)throw new InvalidOperationException("install_lock_held_or_unavailable");
   INFO info;if(!GetFileInformationByHandle(handle,out info)||(info.Attributes&(0x10u|0x400u))!=0||info.Links!=1||info.SizeHigh!=0||info.SizeLow<2||info.SizeLow>1024)throw new InvalidOperationException("invalid_install_lock");
   stream=new FileStream(handle,FileAccess.Read,4096,false);
  }catch{Dispose();throw;}
 }
 public byte[] ReadBytes(){
  if(stream==null||removed)throw new InvalidOperationException("recovery_closed");
  stream.Position=0;byte[] bytes=new byte[stream.Length];int count=0;
  while(count<bytes.Length){int n=stream.Read(bytes,count,bytes.Length-count);if(n==0)throw new InvalidOperationException("install_lock_changed");count+=n;}
  if(stream.ReadByte()!=-1)throw new InvalidOperationException("install_lock_changed");return bytes;
 }
 public void RemoveReviewedHandle(){
  if(stream==null||removed)throw new InvalidOperationException("recovery_closed");
  var value=new DISPOSITION();value.DeleteFile=true;
  if(!SetFileInformationByHandle(handle,4,ref value,(uint)Marshal.SizeOf(typeof(DISPOSITION))))throw new InvalidOperationException("install_lock_remove_unconfirmed");
  removed=true;stream.Dispose();stream=null;handle.Dispose();handle=null;
 }
 public void Dispose(){
  if(stream!=null){stream.Dispose();stream=null;}if(handle!=null){handle.Dispose();handle=null;}
  if(job!=IntPtr.Zero){CloseHandle(job);job=IntPtr.Zero;}
  if(mutex!=null){if(held){mutex.ReleaseMutex();held=false;}mutex.Dispose();mutex=null;}
 }
}
