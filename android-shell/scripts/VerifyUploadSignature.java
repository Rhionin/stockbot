import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.jar.JarFile;

class VerifyUploadSignature {
    public static void main(String[] args) throws Exception {
        if (args.length != 2) {
            throw new IllegalArgumentException("Usage: VerifyUploadSignature <bundle> <upload certificate SHA-256>");
        }
        byte[] expected = HexFormat.of().parseHex(args[1].replace(":", "").strip());
        if (expected.length != 32) {
            throw new IllegalArgumentException("Expected a SHA-256 upload certificate fingerprint.");
        }
        int verified = 0;
        try (var jar = new JarFile(args[0], true)) {
            var entries = jar.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                if (entry.isDirectory() || entry.getName().matches(
                    "(?i)META-INF/(MANIFEST\\.MF|[^/]+\\.(SF|RSA|DSA|EC)|SIG-[^/]+)"
                )) {
                    continue;
                }
                try (var contents = jar.getInputStream(entry)) {
                    contents.transferTo(OutputStream.nullOutputStream());
                }
                var signers = entry.getCodeSigners();
                if (signers == null || signers.length != 1) {
                    throw new SecurityException("A bundle entry is unsigned or has multiple signers.");
                }
                var leaf = signers[0].getSignerCertPath().getCertificates().getFirst();
                byte[] actual = MessageDigest.getInstance("SHA-256").digest(leaf.getEncoded());
                if (!Arrays.equals(expected, actual)) {
                    throw new SecurityException("The bundle signer does not match the Play upload certificate.");
                }
                verified++;
            }
        }
        if (verified == 0) {
            throw new SecurityException("The signed bundle has no content.");
        }
    }
}
