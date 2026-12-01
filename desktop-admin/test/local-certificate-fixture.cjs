'use strict';
// Ephemeral certificates for localhost tests only. Nothing enters any OS/user
// certificate store; callers remove their temporary directory after the test.
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path'),{createHash,X509Certificate}=require('node:crypto');
function generateLocalCertificate(directory,{dnsName='localhost',includeIp=true}={}){
 const script=`$ErrorActionPreference='Stop'
$rsa=[System.Security.Cryptography.RSA]::Create(2048)
try {
 $request=[System.Security.Cryptography.X509Certificates.CertificateRequest]::new(('CN='+$env:KITS_TLS_TEST_DNS),$rsa,[System.Security.Cryptography.HashAlgorithmName]::SHA256,[System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
 $san=[System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
 $san.AddDnsName($env:KITS_TLS_TEST_DNS); if($env:KITS_TLS_TEST_INCLUDE_IP -eq 'true') { $san.AddIpAddress([System.Net.IPAddress]::Loopback) }
 $request.CertificateExtensions.Add($san.Build())
 $request.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true,$false,0,$true))
 $request.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new([System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature -bor [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyEncipherment -bor [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyCertSign,$true))
 $certificate=$request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-1),[DateTimeOffset]::UtcNow.AddDays(1))
 try {
  [IO.File]::WriteAllText((Join-Path $env:KITS_TLS_TEST_DIRECTORY 'certificate.pem'),$certificate.ExportCertificatePem(),[Text.UTF8Encoding]::new($false))
  [IO.File]::WriteAllText((Join-Path $env:KITS_TLS_TEST_DIRECTORY 'private-key.pem'),$rsa.ExportPkcs8PrivateKeyPem(),[Text.UTF8Encoding]::new($false))
 } finally { $certificate.Dispose() }
} finally { $rsa.Dispose() }`;
 const result=spawnSync(process.env.KITS_PWSH_PATH||'pwsh.exe',['-NoProfile','-NonInteractive','-Command',script],{env:{...process.env,KITS_TLS_TEST_DIRECTORY:directory,KITS_TLS_TEST_DNS:dnsName,KITS_TLS_TEST_INCLUDE_IP:String(includeIp)},encoding:'utf8',windowsHide:true});
 if(result.error||result.status!==0)throw Error('local_test_certificate_generation_failed');
 const certificatePath=path.join(directory,'certificate.pem'),cert=fs.readFileSync(certificatePath,'utf8'),key=fs.readFileSync(path.join(directory,'private-key.pem'),'utf8');
 return {cert,key,certificatePath,fingerprint:createHash('sha256').update(new X509Certificate(cert).raw).digest('hex')};
}
module.exports={generateLocalCertificate};
