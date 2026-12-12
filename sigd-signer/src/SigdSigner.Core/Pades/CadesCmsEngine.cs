using System.Formats.Asn1;
using System.Numerics;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

namespace SigdSigner.Core.Pades;

public sealed record CadesVerificationResult(
    bool EstructuraCmsValida,
    bool EsDetachedSinContenidoEmbebido,
    bool CorrespondenciaMessageDigest,
    bool AtributoContentTypeValido,
    bool AtributoSigningCertificateV2Valido,
    bool FirmaCriptograficamenteValida,
    string? AlgoritmoFirma,
    X509Certificate2? CertificadoFirmante,
    IReadOnlyList<X509Certificate2> CertificadosEmbebidos,
    IReadOnlyList<string> Errores
);

/// <summary>
/// Constructor y verificador estricto de CMS/CAdES detached (RFC 5652 + RFC 5035 + ETSI EN 319 142-1 PAdES-B-B)
/// usando exclusivamente primitivas estándar de .NET 10 (System.Formats.Asn1 y System.Security.Cryptography)
/// y el proveedor criptográfico Windows del DNIe (CryptoAPI CSP o CNG KSP).
/// </summary>
public static class CadesCmsEngine
{
    public const string OidSignedData = "1.2.840.113549.1.7.2";
    public const string OidData = "1.2.840.113549.1.7.1";
    public const string OidSha256 = "2.16.840.1.101.3.4.2.1";
    public const string OidRsaEncryption = "1.2.840.113549.1.1.1";
    public const string OidSha256WithRsa = "1.2.840.113549.1.1.11";
    public const string OidEcdsaWithSha256 = "1.2.840.10045.4.3.2";
    public const string OidContentType = "1.2.840.113549.1.9.3";
    public const string OidMessageDigest = "1.2.840.113549.1.9.4";
    public const string OidSigningCertificateV2 = "1.2.840.113549.1.9.16.2.47";

    /// <summary>
    /// Construye un CMS SignedData detached conforme a ETSI EN 319 142-1 (PAdES Baseline B-B)
    /// firmando los signedAttrs con la clave privada del certificado (CryptoAPI CSP o CNG KSP) en un ÚNICO intento.
    /// </summary>
    public static (byte[] CmsDerBytes, string AlgoritmoFirma) ConstruirFirmaCadesDetached(
        X509Certificate2 signerCert,
        byte[] byteRangeSha256,
        string algoritmoClavePublica,
        IReadOnlyList<X509Certificate2>? certificadosAdicionales = null)
    {
        if (byteRangeSha256.Length != 32)
        {
            throw new ArgumentException("El hash SHA-256 del ByteRange debe tener 32 bytes.", nameof(byteRangeSha256));
        }

        // 1. Construir atributos firmados obligatorios PAdES-B-B (RFC 5652 + ETSI EN 319 142-1)
        var attrsDer = new List<byte[]>
        {
            ConstruirAtributoContentType(),
            ConstruirAtributoMessageDigest(byteRangeSha256),
            ConstruirAtributoSigningCertificateV2(signerCert)
        };

        // DER SET OF requiere orden lexicográfico ascendente de los bytes codificados (X.690 §11.6)
        attrsDer.Sort(CompararBytesLexicograficamente);

        // 2. Codificar SET OF (0x31) para firmar (RFC 5652 §5.4)
        var setWriter = new AsnWriter(AsnEncodingRules.DER);
        using (setWriter.PushSetOf())
        {
            foreach (var a in attrsDer)
            {
                setWriter.WriteEncodedValue(a);
            }
        }
        byte[] signedAttrsSetDer = setWriter.Encode();

        // 3. Firmar una sola vez con el proveedor criptográfico del certificado (CryptoAPI CSP o CNG KSP)
        byte[] signatureBytes;
        string sigAlgOid;
        string sigAlgNombre;
        bool escribirNullSigAlg;

        if (string.Equals(algoritmoClavePublica, "RSA", StringComparison.OrdinalIgnoreCase))
        {
            using var rsaPriv = signerCert.GetRSAPrivateKey()
                ?? throw new CryptographicException("No se pudo obtener la clave privada RSA del proveedor criptográfico.");
            signatureBytes = rsaPriv.SignData(signedAttrsSetDer, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
            sigAlgOid = OidSha256WithRsa;
            sigAlgNombre = "RSASSA-PKCS1-v1_5-SHA256";
            escribirNullSigAlg = true;
        }
        else if (string.Equals(algoritmoClavePublica, "ECDSA", StringComparison.OrdinalIgnoreCase))
        {
            using var ecdsaPriv = signerCert.GetECDsaPrivateKey()
                ?? throw new CryptographicException("No se pudo obtener la clave privada ECDSA del proveedor criptográfico.");
            signatureBytes = ecdsaPriv.SignData(signedAttrsSetDer, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
            sigAlgOid = OidEcdsaWithSha256;
            sigAlgNombre = "ECDSA-SHA256";
            escribirNullSigAlg = false;
        }
        else
        {
            throw new CryptographicException($"Algoritmo de clave pública no soportado para PAdES-B-B: {algoritmoClavePublica}");
        }

        // 4. Recolectar certificado firmante y cadena local disponible (sin consultas de red ni OCSP/CRL)
        var certsParaEmbeber = RecolectarCertificadosCadenaLocal(signerCert, certificadosAdicionales);

        // 5. Ensamblar ContentInfo { contentType=id-signedData, content=[0] EXPLICIT SignedData }
        var w = new AsnWriter(AsnEncodingRules.DER);
        using (w.PushSequence())
        {
            w.WriteObjectIdentifier(OidSignedData);
            using (w.PushSequence(new Asn1Tag(TagClass.ContextSpecific, 0, isConstructed: true)))
            {
                // SignedData ::= SEQUENCE
                using (w.PushSequence())
                {
                    w.WriteInteger(1); // version = 1

                    // digestAlgorithms SET OF AlgorithmIdentifier
                    using (w.PushSetOf())
                    {
                        EscribirAlgorithmIdentifier(w, OidSha256, incluirNull: true);
                    }

                    // encapContentInfo (detached: solo eContentType id-data)
                    using (w.PushSequence())
                    {
                        w.WriteObjectIdentifier(OidData);
                    }

                    // certificates [0] IMPLICIT CertificateSet
                    using (w.PushSetOf(new Asn1Tag(TagClass.ContextSpecific, 0, isConstructed: true)))
                    {
                        foreach (var certDer in certsParaEmbeber)
                        {
                            w.WriteEncodedValue(certDer);
                        }
                    }

                    // signerInfos SET OF SignerInfo
                    using (w.PushSetOf())
                    {
                        using (w.PushSequence())
                        {
                            w.WriteInteger(1); // version = 1 (IssuerAndSerialNumber)

                            // sid IssuerAndSerialNumber
                            using (w.PushSequence())
                            {
                                w.WriteEncodedValue(signerCert.IssuerName.RawData);
                                w.WriteInteger(ObtenerSerialPositivo(signerCert));
                            }

                            // digestAlgorithm sha256
                            EscribirAlgorithmIdentifier(w, OidSha256, incluirNull: true);

                            // signedAttrs [0] IMPLICIT SignedAttributes
                            using (w.PushSetOf(new Asn1Tag(TagClass.ContextSpecific, 0, isConstructed: true)))
                            {
                                foreach (var a in attrsDer)
                                {
                                    w.WriteEncodedValue(a);
                                }
                            }

                            // signatureAlgorithm
                            EscribirAlgorithmIdentifier(w, sigAlgOid, incluirNull: escribirNullSigAlg);

                            // signature OCTET STRING
                            w.WriteOctetString(signatureBytes);
                        }
                    }
                }
            }
        }

        return (w.Encode(), sigAlgNombre);
    }

    /// <summary>
    /// Verificador independiente RFC 5652 / ETSI EN 319 142-1 de un CMS SignedData detached frente al hash del ByteRange.
    /// </summary>
    public static CadesVerificationResult VerificarFirmaCadesDetached(byte[] cmsDerBytes, byte[] byteRangeSha256Esperado)
    {
        var errores = new List<string>();
        var certsEmbebidos = new List<X509Certificate2>();

        try
        {
            var rootReader = new AsnReader(cmsDerBytes, AsnEncodingRules.BER);
            var contentInfo = rootReader.ReadSequence();
            string contentType = contentInfo.ReadObjectIdentifier();
            if (contentType != OidSignedData)
            {
                errores.Add($"ContentInfo OID inválido: esperado {OidSignedData}, obtenido {contentType}.");
                return FalloCms(errores, certsEmbebidos);
            }

            var explicit0 = contentInfo.ReadSequence(new Asn1Tag(TagClass.ContextSpecific, 0, isConstructed: true));
            var signedData = explicit0.ReadSequence();
            _ = signedData.ReadInteger(); // version
            _ = signedData.ReadSetOf(); // digestAlgorithms

            // encapContentInfo
            var encap = signedData.ReadSequence();
            string eContentType = encap.ReadObjectIdentifier();
            bool esDetached = !encap.HasData;
            if (eContentType != OidData)
            {
                errores.Add($"encapContentInfo.eContentType inválido: {eContentType}");
            }
            if (!esDetached)
            {
                errores.Add("El CMS contiene eContent embebido; PAdES exige firma detached.");
            }

            // certificates [0] IMPLICIT (opcional en RFC 5652, obligatorio en PAdES-B-B)
            var certTag = new Asn1Tag(TagClass.ContextSpecific, 0, isConstructed: true);
            if (signedData.HasData && signedData.PeekTag() == certTag)
            {
                var certSet = signedData.ReadSetOf(certTag);
                while (certSet.HasData)
                {
                    var certDer = certSet.ReadEncodedValue().ToArray();
                    certsEmbebidos.Add(X509CertificateLoader.LoadCertificate(certDer));
                }
            }

            // crls [1] IMPLICIT (opcional)
            var crlTag = new Asn1Tag(TagClass.ContextSpecific, 1, isConstructed: true);
            if (signedData.HasData && signedData.PeekTag() == crlTag)
            {
                _ = signedData.ReadEncodedValue();
            }

            if (certsEmbebidos.Count == 0)
            {
                errores.Add("El CMS no incorpora el certificado público del firmante.");
                return FalloCms(errores, certsEmbebidos);
            }

            // signerInfos SET OF SignerInfo
            var signerInfos = signedData.ReadSetOf();
            if (!signerInfos.HasData)
            {
                errores.Add("El CMS no contiene ningún SignerInfo.");
                return FalloCms(errores, certsEmbebidos);
            }

            var signerInfo = signerInfos.ReadSequence();
            _ = signerInfo.ReadInteger(); // version

            // sid IssuerAndSerialNumber
            var sid = signerInfo.ReadSequence();
            byte[] sidIssuerRaw = sid.ReadEncodedValue().ToArray();
            BigInteger sidSerial = sid.ReadInteger();

            var certFirmante = certsEmbebidos.FirstOrDefault(c =>
                c.IssuerName.RawData.SequenceEqual(sidIssuerRaw) && ObtenerSerialPositivo(c) == sidSerial);

            if (certFirmante is null)
            {
                errores.Add("No se encontró en SignedData.certificates el certificado correspondiente a SignerIdentifier (IssuerAndSerialNumber).");
                return FalloCms(errores, certsEmbebidos);
            }

            // digestAlgorithm
            var digestAlgSeq = signerInfo.ReadSequence();
            string digestOid = digestAlgSeq.ReadObjectIdentifier();
            if (digestOid != OidSha256)
            {
                errores.Add($"Algoritmo de digest no esperado en SignerInfo: {digestOid} (se exige SHA-256).");
            }

            // signedAttrs [0] IMPLICIT
            var signedAttrsTag = new Asn1Tag(TagClass.ContextSpecific, 0, isConstructed: true);
            if (!signerInfo.HasData || signerInfo.PeekTag() != signedAttrsTag)
            {
                errores.Add("SignerInfo carece de signedAttrs obligatorios para PAdES-B-B.");
                return FalloCms(errores, certsEmbebidos);
            }

            byte[] signedAttrsImplicitEncoded = signerInfo.ReadEncodedValue().ToArray();
            // Re-etiquetar primer byte 0xA0 -> 0x31 (SET OF) para verificación RFC 5652 §5.4
            byte[] signedAttrsForVerify = (byte[])signedAttrsImplicitEncoded.Clone();
            signedAttrsForVerify[0] = 0x31;

            bool contentTypeOk = false;
            bool messageDigestOk = false;
            bool signingCertV2Ok = false;

            var attrsReader = new AsnReader(signedAttrsForVerify, AsnEncodingRules.BER).ReadSetOf();
            while (attrsReader.HasData)
            {
                var attrSeq = attrsReader.ReadSequence();
                string attrOid = attrSeq.ReadObjectIdentifier();
                var attrVals = attrSeq.ReadSetOf();

                if (attrOid == OidContentType)
                {
                    string valOid = attrVals.ReadObjectIdentifier();
                    contentTypeOk = valOid == OidData;
                }
                else if (attrOid == OidMessageDigest)
                {
                    byte[] mdBytes = attrVals.ReadOctetString();
                    messageDigestOk = CryptographicOperations.FixedTimeEquals(mdBytes, byteRangeSha256Esperado);
                }
                else if (attrOid == OidSigningCertificateV2)
                {
                    signingCertV2Ok = ValidarSigningCertificateV2(attrVals, certFirmante);
                }
            }

            if (!contentTypeOk) errores.Add("Atributo firmado id-contentType ausente o distinto de id-data.");
            if (!messageDigestOk) errores.Add("El messageDigest del CMS NO coincide con el SHA-256 del ByteRange del PDF (documento alterado o CMS no corresponde).");
            if (!signingCertV2Ok) errores.Add("Atributo obligatorio ETSI id-aa-signingCertificateV2 ausente o el hash del certificado no coincide.");

            // signatureAlgorithm
            var sigAlgSeq = signerInfo.ReadSequence();
            string sigAlgOid = sigAlgSeq.ReadObjectIdentifier();

            // signature OCTET STRING
            byte[] signatureBytes = signerInfo.ReadOctetString();

            bool firmaValida = false;
            string? algNombre = null;

            if (sigAlgOid == OidSha256WithRsa || sigAlgOid == OidRsaEncryption)
            {
                algNombre = "RSASSA-PKCS1-v1_5-SHA256";
                using var rsaPub = certFirmante.GetRSAPublicKey();
                if (rsaPub is not null)
                {
                    firmaValida = rsaPub.VerifyData(signedAttrsForVerify, signatureBytes, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
                }
            }
            else if (sigAlgOid == OidEcdsaWithSha256)
            {
                algNombre = "ECDSA-SHA256";
                using var ecdsaPub = certFirmante.GetECDsaPublicKey();
                if (ecdsaPub is not null)
                {
                    firmaValida = ecdsaPub.VerifyData(signedAttrsForVerify, signatureBytes, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
                }
            }
            else
            {
                errores.Add($"Algoritmo de firma CMS no soportado: {sigAlgOid}");
            }

            if (!firmaValida)
            {
                errores.Add("La verificación criptográfica de la firma CMS con la clave pública del certificado FALLÓ.");
            }

            return new CadesVerificationResult(
                EstructuraCmsValida: true,
                EsDetachedSinContenidoEmbebido: esDetached,
                CorrespondenciaMessageDigest: messageDigestOk,
                AtributoContentTypeValido: contentTypeOk,
                AtributoSigningCertificateV2Valido: signingCertV2Ok,
                FirmaCriptograficamenteValida: firmaValida && messageDigestOk && contentTypeOk && esDetached,
                AlgoritmoFirma: algNombre,
                CertificadoFirmante: certFirmante,
                CertificadosEmbebidos: certsEmbebidos,
                Errores: errores
            );
        }
        catch (Exception ex)
        {
            errores.Add($"Error al analizar/verificar CMS ASN.1 DER: {ex.Message}");
            return FalloCms(errores, certsEmbebidos);
        }
    }

    private static bool ValidarSigningCertificateV2(AsnReader attrVals, X509Certificate2 certFirmante)
    {
        try
        {
            var scv2 = attrVals.ReadSequence();
            var certsSeq = scv2.ReadSequence();
            if (!certsSeq.HasData) return false;
            var essCertIdV2 = certsSeq.ReadSequence();

            // hashAlgorithm opcional (DEFAULT sha256)
            string hashOid = OidSha256;
            if (essCertIdV2.PeekTag() == Asn1Tag.Sequence)
            {
                var alg = essCertIdV2.ReadSequence();
                hashOid = alg.ReadObjectIdentifier();
            }

            byte[] certHash = essCertIdV2.ReadOctetString();
            if (hashOid != OidSha256) return false;

            byte[] esperado = SHA256.HashData(certFirmante.RawData);
            return CryptographicOperations.FixedTimeEquals(certHash, esperado);
        }
        catch
        {
            return false;
        }
    }

    private static byte[] ConstruirAtributoContentType()
    {
        var w = new AsnWriter(AsnEncodingRules.DER);
        using (w.PushSequence())
        {
            w.WriteObjectIdentifier(OidContentType);
            using (w.PushSetOf())
            {
                w.WriteObjectIdentifier(OidData);
            }
        }
        return w.Encode();
    }

    private static byte[] ConstruirAtributoMessageDigest(byte[] digest)
    {
        var w = new AsnWriter(AsnEncodingRules.DER);
        using (w.PushSequence())
        {
            w.WriteObjectIdentifier(OidMessageDigest);
            using (w.PushSetOf())
            {
                w.WriteOctetString(digest);
            }
        }
        return w.Encode();
    }

    private static byte[] ConstruirAtributoSigningCertificateV2(X509Certificate2 cert)
    {
        byte[] certSha256 = SHA256.HashData(cert.RawData);
        var w = new AsnWriter(AsnEncodingRules.DER);
        using (w.PushSequence())
        {
            w.WriteObjectIdentifier(OidSigningCertificateV2);
            using (w.PushSetOf())
            {
                // SigningCertificateV2 ::= SEQUENCE { certs SEQUENCE OF ESSCertIDv2 }
                using (w.PushSequence())
                {
                    using (w.PushSequence())
                    {
                        // ESSCertIDv2 ::= SEQUENCE { certHash OCTET STRING, issuerSerial IssuerSerial OPTIONAL }
                        using (w.PushSequence())
                        {
                            // hashAlgorithm DEFAULT sha256 se omite en DER estricto
                            w.WriteOctetString(certSha256);

                            // IssuerSerial ::= SEQUENCE { issuer GeneralNames, serialNumber CertificateSerialNumber }
                            using (w.PushSequence())
                            {
                                using (w.PushSequence())
                                {
                                    // GeneralName.directoryName [4] EXPLICIT Name
                                    using (w.PushSequence(new Asn1Tag(TagClass.ContextSpecific, 4, isConstructed: true)))
                                    {
                                        w.WriteEncodedValue(cert.IssuerName.RawData);
                                    }
                                }
                                w.WriteInteger(ObtenerSerialPositivo(cert));
                            }
                        }
                    }
                }
            }
        }
        return w.Encode();
    }

    private static void EscribirAlgorithmIdentifier(AsnWriter w, string oid, bool incluirNull)
    {
        using (w.PushSequence())
        {
            w.WriteObjectIdentifier(oid);
            if (incluirNull)
            {
                w.WriteNull();
            }
        }
    }

    private static BigInteger ObtenerSerialPositivo(X509Certificate2 cert)
    {
        byte[] le = cert.GetSerialNumber();
        return new BigInteger(le, isUnsigned: true, isBigEndian: false);
    }

    /// <summary>
    /// Estima de forma conservadora el tamaño binario del CMS DER (sin truncar ni omitir certificados)
    /// antes de calcular /ByteRange y antes de invocar al DNIe.
    /// </summary>
    public static int EstimarTamanoCmsBinarioBytes(
        X509Certificate2 signerCert,
        IReadOnlyList<X509Certificate2>? certificadosAdicionales = null)
    {
        var certs = RecolectarCertificadosCadenaLocal(signerCert, certificadosAdicionales);
        int bytesCerts = certs.Sum(c => c.Length);
        // Overhead fijo conservador: SignerInfo + signedAttrs + firma RSA/ECDSA + envoltorio ASN.1 + margen de seguridad
        const int overheadYMargen = 8192;
        return bytesCerts + overheadYMargen;
    }

    private static List<byte[]> RecolectarCertificadosCadenaLocal(
        X509Certificate2 signerCert,
        IReadOnlyList<X509Certificate2>? certificadosAdicionales = null)
    {
        var lista = new List<byte[]> { signerCert.RawData };
        var huellas = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { signerCert.Thumbprint };

        try
        {
            using var chain = new X509Chain();
            chain.ChainPolicy.RevocationMode = X509RevocationMode.NoCheck;
            chain.ChainPolicy.VerificationFlags = X509VerificationFlags.AllFlags;
            chain.ChainPolicy.DisableCertificateDownloads = true;
            _ = chain.Build(signerCert);

            foreach (var elem in chain.ChainElements)
            {
                if (huellas.Add(elem.Certificate.Thumbprint))
                {
                    lista.Add(elem.Certificate.RawData);
                }
            }
        }
        catch
        {
            // Mantener al menos el certificado del firmante.
        }

        if (certificadosAdicionales is not null)
        {
            foreach (var extra in certificadosAdicionales)
            {
                if (huellas.Add(extra.Thumbprint))
                {
                    lista.Add(extra.RawData);
                }
            }
        }

        return lista;
    }

    private static int CompararBytesLexicograficamente(byte[] a, byte[] b)
    {
        int len = Math.Min(a.Length, b.Length);
        for (int i = 0; i < len; i++)
        {
            int cmp = a[i].CompareTo(b[i]);
            if (cmp != 0) return cmp;
        }
        return a.Length.CompareTo(b.Length);
    }

    private static CadesVerificationResult FalloCms(List<string> errores, List<X509Certificate2> certs) =>
        new(false, false, false, false, false, false, null, null, certs, errores);
}
