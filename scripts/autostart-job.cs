using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.ComponentModel;
using System.Threading;
// Child creation is suspended until assignment to the kill-on-close job.
// No PID lookup, existing process termination or breakaway is used.
public sealed class KitsnodeAutostartJob : IDisposable {
 [StructLayout(LayoutKind.Sequential)] struct BASIC {public long PerProcessUserTimeLimit,PerJobUserTimeLimit;public uint LimitFlags;public UIntPtr MinimumWorkingSetSize,MaximumWorkingSetSize;public uint ActiveProcessLimit;public UIntPtr Affinity;public uint PriorityClass,SchedulingClass;}
 [StructLayout(LayoutKind.Sequential)] struct IO {public ulong ReadOperationCount,WriteOperationCount,OtherOperationCount,ReadTransferCount,WriteTransferCount,OtherTransferCount;}
 [StructLayout(LayoutKind.Sequential)] struct LIMITS {public BASIC BasicLimitInformation;public IO IoInfo;public UIntPtr ProcessMemoryLimit,JobMemoryLimit,PeakProcessMemoryUsed,PeakJobMemoryUsed;}
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct STARTUP {public uint cb;public string lpReserved,lpDesktop,lpTitle;public uint dwX,dwY,dwXSize,dwYSize,dwXCountChars,dwYCountChars,dwFillAttribute,dwFlags;public ushort wShowWindow,cbReserved2;public IntPtr lpReserved2,hStdInput,hStdOutput,hStdError;}
 [StructLayout(LayoutKind.Sequential)] struct PROCESS {public IntPtr hProcess,hThread;public uint dwProcessId,dwThreadId;}
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attr,string name);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int info,ref LIMITS value,uint length);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string app,StringBuilder command,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref STARTUP si,out PROCESS pi);
 [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateProcess(IntPtr process,uint code);
 [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle,uint timeout);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process,out uint code);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
 IntPtr handle;Mutex mutex;bool held;
 public KitsnodeAutostartJob(string identity) {
  if(String.IsNullOrEmpty(identity)||identity.Length>80)throw new ArgumentException("invalid_identity");
  mutex=new Mutex(false,"Global\\KitsnodeAdminLaunch-"+identity);
  try{held=mutex.WaitOne(0);}catch(AbandonedMutexException){held=true;}
  if(!held){mutex.Dispose();mutex=null;throw new InvalidOperationException("autostart_already_running");}
  handle=CreateJobObject(IntPtr.Zero,"Global\\KitsnodeAdminJob-"+identity);int code=Marshal.GetLastWin32Error();
  if(handle==IntPtr.Zero||code==183){Dispose();throw new InvalidOperationException("autostart_job_unconfirmed");}
  var limits=new LIMITS();limits.BasicLimitInformation.LimitFlags=0x2000;
  if(!SetInformationJobObject(handle,9,ref limits,(uint)Marshal.SizeOf(typeof(LIMITS)))){Dispose();throw new InvalidOperationException("autostart_job_unavailable");}
 }
 static string Quote(string value){var result=new StringBuilder("\"");int slashes=0;foreach(char c in value){if(c=='\\'){slashes++;continue;}if(c=='\"'){result.Append('\\',slashes*2+1);result.Append(c);}else{result.Append('\\',slashes);result.Append(c);}slashes=0;}result.Append('\\',slashes*2);return result.Append('"').ToString();}
 public KitsnodeAutostartChild Start(string executable,string[] arguments,IDictionary<string,string> environment,string directory,bool hidden) {
  if(handle==IntPtr.Zero||!System.IO.Path.IsPathFullyQualified(executable)||!System.IO.Path.IsPathFullyQualified(directory))throw new ArgumentException("invalid_launch");
  var command=new StringBuilder(Quote(executable));foreach(var argument in arguments)command.Append(' ').Append(Quote(argument));
  var keys=new List<string>(environment.Keys);keys.Sort(StringComparer.OrdinalIgnoreCase);var env=new StringBuilder();foreach(var key in keys){if(key.IndexOf('=')>=0||key.IndexOf('\0')>=0||environment[key].IndexOf('\0')>=0)throw new ArgumentException("invalid_environment");env.Append(key).Append('=').Append(environment[key]).Append('\0');}env.Append('\0');
  byte[] bytes=Encoding.Unicode.GetBytes(env.ToString());IntPtr block=Marshal.AllocHGlobal(bytes.Length);Marshal.Copy(bytes,0,block,bytes.Length);Array.Clear(bytes,0,bytes.Length);var startup=new STARTUP();startup.cb=(uint)Marshal.SizeOf(typeof(STARTUP));if(hidden){startup.dwFlags=1;startup.wShowWindow=0;}PROCESS child;
  try{if(!CreateProcess(executable,command,IntPtr.Zero,IntPtr.Zero,false,0x4|0x400|(hidden?0x08000000u:0),block,directory,ref startup,out child))throw new InvalidOperationException("autostart_child_unavailable");}
  finally{for(int index=0;index<bytes.Length;index++)Marshal.WriteByte(block,index,0);Marshal.FreeHGlobal(block);}
  try{if(!AssignProcessToJobObject(handle,child.hProcess)||ResumeThread(child.hThread)==0xffffffff){TerminateProcess(child.hProcess,1);WaitForSingleObject(child.hProcess,5000);throw new InvalidOperationException("autostart_child_unconfirmed");}return new KitsnodeAutostartChild(child.hProcess);}
  catch{CloseHandle(child.hProcess);throw;}finally{CloseHandle(child.hThread);}
 }
 public void Dispose(){if(handle!=IntPtr.Zero){CloseHandle(handle);handle=IntPtr.Zero;}if(mutex!=null){if(held){mutex.ReleaseMutex();held=false;}mutex.Dispose();mutex=null;}}
 public sealed class KitsnodeAutostartChild:IDisposable {
  IntPtr handle;internal KitsnodeAutostartChild(IntPtr value){handle=value;}
  public bool HasExited {get{return handle==IntPtr.Zero||WaitForSingleObject(handle,0)==0;}}
  public int ExitCode {get{uint value;if(handle==IntPtr.Zero||!GetExitCodeProcess(handle,out value)||value==259)throw new InvalidOperationException("child_active");return unchecked((int)value);}}
  public bool Wait(int milliseconds){return handle==IntPtr.Zero||WaitForSingleObject(handle,(uint)milliseconds)==0;}
  public void Dispose(){if(handle!=IntPtr.Zero){CloseHandle(handle);handle=IntPtr.Zero;}}
 }
}
